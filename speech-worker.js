/*
 * Avamat adapter for TinyASR and TinyLID, Apache-2.0 upstream:
 * https://github.com/dkaraush/tinyasr
 * Pinned upstream commit c2e03f26442ab2e4b9e14c3919a85eede2f86d84.
 * Native streaming and optional shared-memory WASM; no audio is uploaded. API based on upstream web demo.
 */
"use strict";
const ROOT="https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/";
const utf8=new TextEncoder(),decoder=new TextDecoder();
let x,MEM,prepared=null,preparedModel=0,working=false,session=0,threads=1,helpers=[],ctl,runTask;
const BEAM=4;
function status(state,detail,percent=null){postMessage({type:"status",state,detail,percent})}
let batch=new Map(),lastReport=0,started=0;
function beginBatch(paths){batch=new Map(paths.map(p=>[p,{got:0,total:null,done:false,cached:false}]));lastReport=0;started=performance.now()}
function report(force=false){const now=performance.now();if(!force&&now-lastReport<250)return;lastReport=now;const rows=[...batch.values()],got=rows.reduce((n,r)=>n+r.got,0),known=rows.every(r=>r.total!==null),total=known?rows.reduce((n,r)=>n+r.total,0):null,network=rows.reduce((n,r)=>n+(r.cached?0:r.got),0),speed=network/Math.max((now-started)/1000,.25),done=rows.every(r=>r.done);postMessage({type:"status",state:"downloading",detail:"در حال دریافت مدل‌ها…",percent:done?100:total>0?Math.min(99,100*got/total):null,metrics:{got,total,speed,eta:total!==null&&speed>0?Math.max(0,(total-got)/speed):null}})}
async function fetchBytes(path,label){
  if(!batch.has(path))beginBatch([path]);const row=batch.get(path),url=ROOT+path;let cache=null;
  try{cache=await caches.open("avamat-tinyasr-v1");const hit=await cache.match(url);if(hit){const buf=await hit.arrayBuffer();Object.assign(row,{got:buf.byteLength,total:buf.byteLength,done:true,cached:true});report(true);return buf}}catch{}
  for(let attempt=0;attempt<3;attempt++){
    try{
      Object.assign(row,{got:0,total:null,done:false});report(true);
      const res=await fetch(url,{credentials:"omit"});
      if(!res.ok){const e=new Error("دریافت "+label+" ناموفق بود (HTTP "+res.status+").");e.permanent=res.status>=400&&res.status<500&&res.status!==408&&res.status!==429;throw e}
      const length=Number(res.headers.get("content-length"));row.total=length>0?length:null;
      let buf;if(!res.body){buf=await res.arrayBuffer()}else{const reader=res.body.getReader(),parts=[];for(;;){const {done,value}=await reader.read();if(done)break;parts.push(value);row.got+=value.byteLength;if(row.total!==null&&row.got>row.total)row.total=null;report()}buf=await new Blob(parts).arrayBuffer()}
      Object.assign(row,{got:buf.byteLength,total:buf.byteLength,done:true});report(true);try{await cache?.put(url,new Response(buf.slice(0)))}catch{}return buf;
    }catch(e){if(e.permanent||attempt===2)throw e;await new Promise(r=>setTimeout(r,750*(attempt+1)))}
  }
}
async function unpack(buf){const a=new Uint8Array(buf);if(a[0]!==31||a[1]!==139)return buf;if(!self.DecompressionStream)throw new Error("مرورگر از بازکردن مدل فشرده پشتیبانی نمی‌کند؛ مرورگر را به‌روز کن.");return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()}
// Shared-memory task loop follows the upstream web demo (Apache-2.0).
function parallel_for(n,task,ctx){
  ctl[1]=n;ctl[4]=task;ctl[5]=ctx;Atomics.store(ctl,2,0);Atomics.store(ctl,3,0);
  Atomics.add(ctl,0,1);Atomics.notify(ctl,0);
  for(;;){const i=Atomics.add(ctl,2,1);if(i>=n)break;runTask(task,ctx,i)}
  const deadline=performance.now()+30000;
  while(Atomics.load(ctl,3)<helpers.length){if(performance.now()>deadline)throw new Error("مهلت پردازش چند‌هسته‌ای پایان یافت.");Atomics.wait(ctl,3,Atomics.load(ctl,3),10)}
}
async function pick(name){let b;try{b=await fetchBytes("web/"+name+"-relaxed.wasm","هستهٔ پردازش گفتار")}catch{}if(!b||!WebAssembly.validate(b))b=await fetchBytes("web/"+name+".wasm","هستهٔ پردازش گفتار");return b}
async function wasm(maxThreads=4){
  const now=()=>performance.now()/1000;
  const desired=self.crossOriginIsolated&&typeof SharedArrayBuffer==="function"?Math.min(maxThreads,navigator.hardwareConcurrency||1):1;
  if(desired>1){try{
    const b=await pick("tinyasr-mt");
    MEM=new WebAssembly.Memory({initial:1024,maximum:16384,shared:true});
    ctl=new Int32Array(new SharedArrayBuffer(64));
    const mod=new WebAssembly.Module(b), ex=new WebAssembly.Instance(mod,{env:{memory:MEM,now,parallel_for}}).exports;
    runTask=ex.tinyasr_web_task;if(!runTask)throw new Error("missing threaded ABI");
    const jobs=[];for(let i=1;i<desired;i++){
      const stack=ex.tinyasr_alloc(1<<20),tls=ex.tinyasr_alloc(ex.__tls_size.value);if(!stack||!tls)throw new Error("helper allocation failed");
      const w=new Worker(new URL("./speech-thread.js",self.location.href));helpers.push(w);
      jobs.push(new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("helper timeout")),10000);w.onmessage=()=>{clearTimeout(timer);resolve()};w.onerror=()=>{clearTimeout(timer);reject(new Error("helper failed"))}}));
      w.postMessage({mod,memory:MEM,ctl,top:stack+(1<<20),tls});
    }
    await Promise.all(jobs);threads=desired;return ex;
  }catch(e){helpers.forEach(w=>w.terminate());helpers=[];threads=1;runTask=null}}
  const b=await pick("tinyasr"),ex=new WebAssembly.Instance(new WebAssembly.Module(b),{env:{now}}).exports;MEM=ex.memory;return ex;
}
const mem=()=>new Uint8Array(MEM.buffer);
function str(p){if(!p)return "";const a=mem();let end=p;while(end<a.length&&a[end])end++;return decoder.decode(a.subarray(p,end))}
function put(bytes,allocator=x.tinyasr_alloc){const p=allocator(bytes.byteLength);if(!p)throw new Error("حافظهٔ کافی برای موتور وجود ندارد.");mem().set(bytes,p);return [p,bytes.byteLength]}
function free(a){x.tinyasr_dealloc(a[0],a[1])}
function pcmPtr(pcm,fn){const p=x.tinyasr_alloc(pcm.length*4);if(!p)throw new Error("حافظهٔ کافی برای صوت نیست.");new Float32Array(MEM.buffer,p,pcm.length).set(pcm);try{return fn(p)}finally{x.tinyasr_dealloc(p,pcm.length*4)}}
function createFile(model,lang){const l=put(utf8.encode(lang+"\0")),err=x.tinyasr_alloc(512);mem()[err]=0;try{const f=x.tinyasr_file_new(model,l[0],BEAM,err,512);if(!f)throw new Error(str(err)||"شروع تشخیص ناموفق بود.");return f}finally{free(l);x.tinyasr_dealloc(err,512)}}
async function loadModel(pack){
  beginBatch(["models/"+pack,"models/silero_vad.onnx.gz","models/tinypar.tpar.gz"]);
  const [b,v,p]=await Promise.all([fetchBytes("models/"+pack,"مدل زبان"),fetchBytes("models/silero_vad.onnx.gz","تشخیص گفتار"),fetchBytes("models/tinypar.tpar.gz","مدل پاراگراف‌بندی")]);
  status("processing","مدل در حال آماده‌سازی است…");
  const a=put(new Uint8Array(await unpack(b))),vad=put(new Uint8Array(await unpack(v))),err=x.tinyasr_alloc(512);mem()[err]=0;let model;
  try{model=x.tinyasr_load(a[0],a[1],vad[0],vad[1],err,512);if(!model)throw new Error(str(err)||"بارگذاری مدل ناموفق بود.")}finally{free(a);free(vad);x.tinyasr_dealloc(err,512)}
  if(!x.tinyasr_set_para)throw new Error("موتور از مدل پاراگراف‌بندی پشتیبانی نمی‌کند.");
  const pa=put(new Uint8Array(await unpack(p))),pe=x.tinyasr_alloc(512);
  try{mem()[pe]=0;if(x.tinyasr_set_para(model,pa[0],pa[1],pe,512)!==1)throw new Error(str(pe)||"بارگذاری مدل پاراگراف‌بندی ناموفق بود.")}finally{free(pa);x.tinyasr_dealloc(pe,512)}
  if(threads>1)x.tinyasr_set_parallel_for(model,x.tinyasr_web_parallel_for(),0,threads);
  return model;
}
async function detectLanguage(pcm,catalog){
  if(!pcm||pcm.length<8000)throw new Error("گفتار کافی برای تشخیص خودکار وجود ندارد.");
  beginBatch(["models/tinylid.bin.gz","models/silero_vad.onnx.gz"]);
  const [data,vad]=await Promise.all([fetchBytes("models/tinylid.bin.gz","مدل تشخیص زبان").then(unpack),fetchBytes("models/silero_vad.onnx.gz","تشخیص گفتار").then(unpack)]);
  if(!x.tinylid_set_vad||!x.tinylid_speech)throw new Error("موتور از تشخیص زبان پشتیبانی نمی‌کند.");
  status("processing","تشخیص زبان با تشخیص گفتار…");
  const b=put(new Uint8Array(data),x.tinylid_alloc),v=put(new Uint8Array(vad),x.tinylid_alloc);
  let h=0,a=0,o=0,q=0,n=0;const clip=pcm.subarray(0,960000),size=clip.length*4;
  let result;
  try{
    h=x.tinylid_load(b[0],b[1]);if(!h||x.tinylid_set_vad(h,v[0],v[1])!==0)throw new Error("مدل تشخیص زبان یا گفتار باز نشد.");
    if(threads>1)x.tinylid_set_parallel_for(h,x.tinyasr_web_parallel_for(),0,threads);
    n=x.tinylid_num_languages(h);a=x.tinylid_alloc(size);q=x.tinylid_alloc(size);o=x.tinylid_alloc(n*4);
    if(!a||!q||!o)throw new Error("حافظه برای تشخیص زبان کافی نیست.");
    new Float32Array(MEM.buffer,a,clip.length).set(clip);
    const speech=Number(x.tinylid_speech(h,a,clip.length,q));
    if(speech<8000)throw new Error("گفتار کافی پیدا نشد؛ زبان را دستی انتخاب کن.");
    const predict=threads>1?x.tinylid_predict_parallel:x.tinylid_predict;
    if(predict(h,q,Math.min(speech,480000),16000,0,o)!==0)throw new Error("تشخیص زبان ناموفق بود.");
    const scores=new Float32Array(MEM.buffer,o,n).slice();let best=0;for(let i=1;i<n;i++)if(scores[i]>scores[best])best=i;
    result={lang:str(x.tinylid_language(h,best)),p:scores[best],speech};
  }finally{if(a)x.tinylid_dealloc(a,size);if(q)x.tinylid_dealloc(q,size);if(o)x.tinylid_dealloc(o,n*4);if(h)x.tinylid_free(h);x.tinylid_dealloc(b[0],b[1]);x.tinylid_dealloc(v[0],v[1])}
  const aliases={nn:"no-Nynorsk",no:"no-Bokmål",kmr:"ku-Kurmanji",ckb:"ku-Sorani",zh:"zh-Hans"};
  const mapped=aliases[result.lang]||result.lang, opt=catalog.find(c=>c.lang===mapped)||catalog.find(c=>c.lang.split("-")[0]===mapped);
  if(!opt||result.p<(result.speech<32000?.75:.60))throw new Error("تشخیص خودکار مطمئن نبود ("+result.lang+"، "+Math.round(result.p*100)+"٪). زبان را دستی انتخاب کن.");
  postMessage({type:"detected",...opt,p:result.p,threads});return opt;
}
function setContext(handle,kind,context){
  if(!context||!x["tinyasr_"+kind+"_set_context"])return;
  const a=put(utf8.encode(context.slice(0,1000)+"\0"));
  try{x["tinyasr_"+kind+"_set_context"](handle,a[0],0,0,1.5)}finally{free(a)}
}
function createSession(lang,context){
  const l=put(utf8.encode(lang+"\0")),err=x.tinyasr_alloc(512);mem()[err]=0;
  try{const s=x.tinyasr_session_new(preparedModel,l[0],x.tinyasr_clock(),BEAM,0,err,512);if(!s)throw new Error(str(err)||"شروع تبدیل زنده ناموفق بود.");setContext(s,"session",context);return s}finally{free(l);x.tinyasr_dealloc(err,512)}
}
function sendEvents(ptr){if(ptr){const events=JSON.parse(str(ptr));if(Array.isArray(events)&&events.length)postMessage({type:"events",events})}}
self.onmessage=async e=>{
  const m=e.data;if(working||!["prepare","transcribe","detect","liveStart","liveAudio","liveStop"].includes(m.type))return;
  working=true;
  try{
    if(m.type==="detect"){x=await wasm(1);await detectLanguage(m.pcm,m.catalog);postMessage({type:"detectionDone"});return;}
    if(m.type==="prepare"){
      beginBatch(["web/tinyasr-relaxed.wasm"]);
      x=await wasm(m.maxThreads||4);
      const opt=m.lang==="auto"?await detectLanguage(m.pcm,m.catalog):{lang:m.lang,pack:m.pack,name:m.name};
      if(!/^[-a-z0-9]+\.tzf\.gz$/i.test(opt.pack)||!m.catalog.some(c=>c.pack===opt.pack&&c.lang===opt.lang))throw new Error("مدل انتخاب‌شده معتبر نیست.");
      preparedModel=await loadModel(opt.pack);prepared=opt;
      const probe=createFile(preparedModel,opt.lang);x.tinyasr_file_free(probe);
      postMessage({type:"prepared",...opt,threads,live:!!x.tinyasr_session_new});return;
    }
    if(!prepared||!preparedModel)throw new Error("ابتدا مدل زبان را فعال کن.");
    if(m.type==="liveStart"){if(session)x.tinyasr_session_free(session);session=createSession(prepared.lang,m.context);postMessage({type:"liveReady"});return}
    if(m.type==="liveAudio"){if(session&&m.pcm.length)sendEvents(pcmPtr(m.pcm,p=>x.tinyasr_session_push(session,p,m.pcm.length)));postMessage({type:"liveAck"});return}
    if(m.type==="liveStop"){if(session){try{sendEvents(x.tinyasr_session_finish(session))}finally{x.tinyasr_session_free(session);session=0}}postMessage({type:"liveDone"});return}
    const opt=prepared,f=createFile(preparedModel,opt.lang),total=m.pcm.length/16000;
    setContext(f,"file",m.context);status("processing","تبدیل صوت · "+opt.name,0);
    const drain=()=>{for(let r;(r=x.tinyasr_file_next(f));){const words=JSON.parse(str(r));if(Array.isArray(words)&&words.length)postMessage({type:"words",words});const done=x.tinyasr_file_position(f)/total;status("processing","در حال تبدیل · "+opt.name,Math.min(100,100*done))}};
    try{for(let i=0;i<m.pcm.length;i+=80000){const c=m.pcm.subarray(i,Math.min(i+80000,m.pcm.length));pcmPtr(c,p=>x.tinyasr_file_push(f,p,c.length));drain()}x.tinyasr_file_finish(f);drain()}finally{x.tinyasr_file_free(f)}
    postMessage({type:"done",lang:opt.lang,name:opt.name});
  }catch(err){const detail=String(err?.message||err);postMessage({type:"error",detail:/[\u0600-\u06ff]/.test(detail)?detail:"خطای موتور گفتار: "+detail})}
  finally{working=false}
};
