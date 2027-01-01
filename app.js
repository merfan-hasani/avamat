import {createDocx} from "./docx.mjs";
import {setupTextTools} from "./text-tools.mjs";
import {chooseFolder,getFolder,writeSession,sessionsZip,supportsFolder,requestLocalPersistence,storageMode} from "./storage.mjs";
document.documentElement.classList.add("js");
const $=id=>document.getElementById(id),audio=$("audio"),canvas=$("wave"),ctx=canvas.getContext("2d"),waveTip=$("waveTip"),text=$("transcript"),select=$("language");
const fa=n=>n.toLocaleString("fa-IR"),esc=s=>String(s??"").replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
const store={get(k){try{return localStorage.getItem(k)}catch{return null}},set(k,v){try{localStorage.setItem(k,v);return true}catch{return false}}};
let recorder=null,stream=null,recordContext=null,analyser=null,pending=false,finalizing=false,recordCancelled=false,recordError=false,recordElapsed=0,recordStart=0,frame=0,lastSample=0,liveLevels=[],peaks=null,total=0,currentFile=null,objectUrl=null,loadId=0,loading=false,toastTimer=null,copyTimer=null;
let currentId=null,dirty=false,sessionName="",saving=false,audioSaved=false,historyUnreadable=false;
let selectedFolder=null;
let smart=null;
let live=null,lidWorker=null,lastTimedWords=[];
let asrBusy=false,asrState="notReady",asrWorker=null,asrJob=0,asrDetected=null,asrRetry=null,asrPrepared=null,asrPhase="",modelCached=false;
const isRec=()=>recorder?.state==="recording",isRecording=()=>!!recorder&&recorder.state!=="inactive";
const ordinaryBusy=()=>pending||isRecording()||finalizing||loading||saving||asrBusy;
const busy=ordinaryBusy;
const MODEL_ROOT="https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/";
async function checkCached(){const o=selectedLang(),file=o.dataset.pack||"tinylid.bin.gz";let hit=false;try{const c=await caches.open("avamat-tinyasr-v1");hit=(await Promise.all([file,"silero_vad.onnx.gz","tinypar.tpar.gz"].map(f=>c.match(MODEL_ROOT+f)))).every(Boolean)}catch{}if(o===selectedLang()){modelCached=hit;updateSave()}return hit}
const setStatus=s=>$("statusText").textContent=s;
const duration=t=>{t=Number.isFinite(t)?Math.max(0,t):0;const p=n=>String(Math.floor(n)).padStart(2,"0");return p(t/60)+":"+p(t%60)};
const clock=t=>{$("clock").innerHTML=duration(t)+"<span>."+String(Math.floor((Number.isFinite(t)?t:0)*100%100)).padStart(2,"0")+"</span>"};
function toast(msg,undo){const t=$("toast");t.querySelector("span").textContent=msg;const b=t.querySelector("button");b.hidden=!undo;b.onclick=()=>{undo();t.classList.remove("show")};t.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove("show"),undo?6000:4500)}
function setDirty(){dirty=true;updateSessionLabel()}
function updateSessionLabel(){}
function modelReady(){const o=selectedLang();return !!asrWorker&&!!asrPrepared&&asrPrepared.selection===o.value&&asrPrepared.selectionPack===(o.dataset.pack||"")&&(o.value!=="auto"||asrPrepared.file===currentFile)}
function updateSave(){
  $("newSession").disabled=busy();$("languageTrigger").disabled=busy();
  $("convertButton").disabled=!currentFile||!modelReady()||busy()||!window.Worker||!window.WebAssembly;
  const ready=modelReady();
  $("liveEnabled").disabled=busy();$("multiCore").disabled=busy();$("parallelLid").disabled=busy()||selectedLang().value==="auto";$("downloadSrt").disabled=busy()||!lastTimedWords.length;
  $("activateModel").disabled=busy()||ready||!window.Worker||!window.WebAssembly;
  $("activateModel").classList.toggle("ready",ready);
  $("activateModel").innerHTML=icon(ready?"check":"cloud")+"<span>"+(ready?"مدل آماده است":modelCached?"بارگذاری مدل":"دانلود مدل")+"</span>";
  $("recordButton").disabled=finalizing||(asrBusy&&!isRecording())||pending;$("audioFile").disabled=asrBusy;$("removeButton").disabled=asrBusy||!currentFile;
  $("saveAudio").disabled=!currentFile||busy();$("saveText").disabled=!text.value.trim()||busy();
  $("clearText").disabled=!text.value.trim()||busy();
  $("saveSession").disabled=busy()||!(currentFile&&$("saveAudio").checked||text.value.trim()&&$("saveText").checked);smart?.refresh();
}

const PATHS={
play:'<path d="M7 4v16l13 -8z"/>',
pause:'<path d="M6 5m0 1a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z"/><path d="M14 5m0 1a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1z"/>',
sun:'<path d="M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7"/>',
moon:'<path d="M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z"/>',
check:'<path d="M5 12l5 5l10 -10"/>',
cloud:'<path d="M7 18a4.6 4.4 0 0 1 0 -9a5 4.5 0 0 1 11 2h1a3.5 3.5 0 0 1 0 7h-1"/><path d="M9 15l3 3l3 -3"/><path d="M12 12l0 6"/>',
copy:'<path d="M7 7m0 2.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667z"/><path d="M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1"/>',
music:'<path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z"/><path d="M11 16m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/><path d="M12 16l0 -5l2 1"/>',
x:'<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>'};
const icon=n=>`<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[n]}</svg>`;

function drawWave(){
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
  const d=devicePixelRatio||1;if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d)}ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
  const css=getComputedStyle(canvas),on=css.getPropertyValue("--accent").trim(),off=css.getPropertyValue("--wave").trim();
  const levels=isRecording()?liveLevels:peaks,played=total?Math.min(1,audio.currentTime/total):0;
  if(!levels||!levels.some(x=>x>.002)){ctx.fillStyle=off;ctx.fillRect(0,h/2,w,1.5)}
  else{const n=Math.max(1,Math.min(160,Math.floor(w/4))),step=w/n,bw=Math.max(1,step-1.6);for(let i=0;i<n;i++){const v=levels[Math.min(levels.length-1,Math.floor(i/n*levels.length))]||0,bh=Math.max(1,Math.min(1,v)*(h-8));ctx.fillStyle=isRecording()||i/n<played?on:off;ctx.fillRect(i*step,(h-bh)/2,bw,bh)}}
  if(!isRecording()&&currentFile&&total){ctx.fillStyle=on;ctx.fillRect(Math.min(w-2,Math.max(0,played*w)),2,2,h-4)}
  canvas.setAttribute("aria-valuemax",String(Math.round(total)));canvas.setAttribute("aria-valuenow",String(Math.min(Math.round(total),Math.round(audio.currentTime||0))));canvas.setAttribute("aria-valuetext",duration(audio.currentTime)+" از "+duration(total));canvas.setAttribute("aria-disabled",String(!currentFile||!total||!!isRecording()));
}
function playLabel(){const p=audio.paused;$("playButton").innerHTML=icon(p?"play":"pause")+(p?"پخش":"مکث")}
function clearAudio(){lastTimedWords=[];if(asrPrepared?.selection==="auto")invalidateASR();loadId++;loading=false;audio.pause();audio.removeAttribute("src");audio.load();if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;currentFile=null;asrDetected=null;asrRetry=null;audioSaved=false;peaks=null;total=0;$("saveAudio").checked=false;$("audioFile").value="";$("fileName").textContent="ورودی صوتی";$("fileInfo").textContent="هنوز فایلی انتخاب نشده";$("dropZone").classList.remove("loaded");waveTip.classList.remove("show");$("playButton").disabled=$("removeButton").disabled=true;playLabel();clock(0);setStatus("آمادهٔ ضبط");drawWave();renderEngineState("notReady");updateSave()}
function fileError(file,err){if(err?.name==="NotSupportedError"||err?.name==="EncodingError"||err?.name==="DataError")return "فایل خراب است یا قالب/کُدک آن در این مرورگر پشتیبانی نمی‌شود.";if(err?.name==="QuotaExceededError"||err?.name==="RangeError"||/memory|alloc/i.test(err?.message||""))return "حافظهٔ کافی برای پردازش این فایل وجود ندارد؛ فایل کوچک‌تری امتحان کن.";return "خواندن یا رمزگشایی فایل ممکن نبود؛ فایل سالم و سازگار یا کوچک‌تری امتحان کن."}
async function attachFile(file,{restore=false,fromRecording=false}={}){
  if(!file)return false;if(!fromRecording)lastTimedWords=[];if((busy()&&!fromRecording&&!restore)) {toast("اول عملیات جاری را تمام کن");return false}
  if(!file.size){toast("فایل خالی یا خراب است.");return false}

  const genericType=!file.type||file.type==="application/octet-stream";
  if(!genericType&&!/^(audio|video)\//i.test(file.type)&&!/\.(mp3|wav|m4a|ogg|opus|flac|webm|mp4|mov|aac)$/i.test(file.name)){toast("این فایل صوتی یا ویدیوییِ پشتیبانی‌شده نیست.");return false}
  if(currentFile&&!restore&&!fromRecording&&dirty&&!confirm("صوت فعلی ذخیره نشده است. با فایل جدید جایگزین شود؟"))return false;
  const id=++loadId;loading=true;audio.pause();setStatus("در حال خواندن فایل…");updateSave();let ac;
  try{
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw new Error("AudioContext unavailable");
    ac=new AC();const buffer=await ac.decodeAudioData(await file.arrayBuffer());if(id!==loadId)return false;
    if(!buffer.length||!buffer.duration)throw new DOMException("Empty audio","EncodingError");
    const bars=480,raw=new Array(bars).fill(0);
    for(let c=0;c<buffer.numberOfChannels;c++){const data=buffer.getChannelData(c);for(let i=0;i<bars;i++){let start=Math.floor(i*data.length/bars),end=Math.floor((i+1)*data.length/bars),p=0;for(let j=start;j<end;j++)p=Math.max(p,Math.abs(data[j]));raw[i]=Math.max(raw[i],p)}}

    const realPeaks=raw.map(x=>Math.min(1,x)),dur=buffer.duration;
    if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=URL.createObjectURL(file);audio.src=objectUrl;audio.load();if(asrPrepared?.selection==="auto"&&asrPrepared.file!==file){if(fromRecording&&live?.finished)asrPrepared.file=file;else invalidateASR()}currentFile=file;asrDetected=null;asrRetry=null;audioSaved=restore;peaks=realPeaks;total=dur;$("saveAudio").checked=restore;
    $("fileName").textContent=file.name;$("fileInfo").textContent=fa(+(file.size/1048576).toFixed(2))+" مگابایت · "+duration(total);$("dropZone").classList.add("loaded");$("playButton").disabled=$("removeButton").disabled=false;clock(0);drawWave();setStatus("فایل آمادهٔ پخش");if(!restore)setDirty();renderEngineState("notReady",null,"صوت آمادهٔ تبدیل است");return true;
  }catch(err){if(id===loadId){const msg=fileError(file,err);setStatus(msg);toast(msg)}return false}
  finally{if(ac)ac.close().catch(()=>{});if(id===loadId){loading=false;updateSave()}}
}
audio.onloadedmetadata=()=>{if(currentFile&&Number.isFinite(audio.duration)&&audio.duration>0){total=audio.duration;drawWave()}};
audio.onplay=()=>{playLabel();setStatus("در حال پخش");cancelAnimationFrame(frame);const playback=()=>{if(!audio.paused&&!isRecording()){clock(audio.currentTime);drawWave();frame=requestAnimationFrame(playback)}};playback()};
audio.onpause=audio.onended=()=>{if(!isRecording()){cancelAnimationFrame(frame);playLabel();if(currentFile&&!loading)setStatus(audio.ended?"پخش پایان یافت":"پخش متوقف است");drawWave()}};
audio.ontimeupdate=()=>{if(!isRecording()&&!loading){clock(audio.currentTime);drawWave()}};
audio.onerror=()=>{if(currentFile&&!loading){setStatus("مرورگر نمی‌تواند این فایل را پخش کند.");$("playButton").disabled=true;toast("پخش فایل ممکن نیست.")}};
function seek(t){if(total&&currentFile&&!isRecording()&&!loading){try{audio.currentTime=Math.max(0,Math.min(total,t));clock(audio.currentTime);drawWave()}catch{toast("جابه‌جایی زمان در این فایل ممکن نیست.")}}}
canvas.onclick=e=>{const r=canvas.getBoundingClientRect();seek((e.clientX-r.left)/r.width*total)};
canvas.onkeydown=e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();seek(e.key==="Home"?0:e.key==="End"?total:audio.currentTime+(e.key==="ArrowRight"?5:-5))}};
canvas.addEventListener("pointermove",e=>{if(!total||!currentFile||isRecording())return;const r=canvas.getBoundingClientRect(),t=Math.max(0,Math.min(total,(e.clientX-r.left)/r.width*total));waveTip.textContent=duration(t);waveTip.style.left=Math.max(26,Math.min(r.width-26,e.clientX-r.left))+"px";waveTip.classList.add("show")});
canvas.addEventListener("pointerleave",()=>waveTip.classList.remove("show"));
$("playButton").onclick=()=>{if(!isRecording()&&!loading&&!pending&&!finalizing)audio.paused?audio.play().catch(()=>toast("این فایل قابل پخش نیست")):audio.pause()};
$("removeButton").onclick=()=>{if(busy())return;if(currentFile&&confirm("صوت از جلسهٔ جاری برداشته شود؟")){clearAudio();setDirty()}};

function recUI(on,paused=false){$("recordButton").classList.toggle("recording",on);$("recordButton").setAttribute("aria-label",on?"پایان ضبط":"شروع ضبط");document.body.classList.toggle("is-recording",on&&!paused);$("recordTitle").textContent=on?(paused?"ضبط مکث شده":"در حال ضبط…"):"ضبط صدا";$("recordSub").textContent=on?"دکمهٔ قرمز: پایان ضبط":"برای شروع بزن";$("pauseRecord").hidden=!on;$("pauseRecord").textContent=paused?"ادامهٔ ضبط":"مکث ضبط";updateSave()}
function releaseMic(){cancelAnimationFrame(frame);stream?.getTracks().forEach(t=>t.stop());stream=null;analyser=null;recordContext?.close().catch(()=>{});recordContext=null;$("recordButton").style.setProperty("--level",0)}
function micError(e){return e?.name==="NotAllowedError"?"اجازهٔ میکروفون داده نشد؛ دسترسی را در مرورگر فعال کن.":e?.name==="NotFoundError"?"میکروفونی پیدا نشد.":e?.name==="NotReadableError"?"میکروفون در دسترس نیست یا برنامهٔ دیگری از آن استفاده می‌کند.":"ضبط ممکن نیست؛ دسترسی میکروفون، HTTPS/localhost و پشتیبانی مرورگر را بررسی کن."}
function recordingLoop(now){if(!isRecording())return;if(isRec()){clock((recordElapsed+performance.now()-recordStart)/1000);if(analyser&&now-lastSample>=45){const data=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(data);let peak=0,sum=0;for(const x of data){peak=Math.max(peak,Math.abs(x));sum+=x*x}const rms=Math.sqrt(sum/data.length),level=rms<.002?0:Math.min(1,peak);liveLevels.shift();liveLevels.push(level);$("recordButton").style.setProperty("--level",Math.min(1,rms*3));lastSample=now;drawWave()}}frame=requestAnimationFrame(recordingLoop)}
$("recordButton").onclick=async()=>{
  if(isRecording()){if(finalizing)return;finalizing=true;updateSave();await flushCapture();recorder.stop();releaseMic();updateSave();return}if(busy())return;
  if(currentFile&&dirty&&!confirm("صوت فعلی ذخیره نشده است. با ضبط جدید جایگزین شود؟"))return;
  pending=true;$("recordButton").disabled=true;setStatus("منتظر اجازهٔ میکروفون…");updateSave();
  try{
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error("unsupported");
    stream=await navigator.mediaDevices.getUserMedia({audio:true});const AC=window.AudioContext||window.webkitAudioContext;recordContext=new AC();await recordContext.resume();analyser=recordContext.createAnalyser();analyser.fftSize=1024;const source=recordContext.createMediaStreamSource(stream);source.connect(analyser);
    recorder=new MediaRecorder(stream);const chunks=[],type=recorder.mimeType;recordCancelled=false;recordError=false;
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    recorder.onerror=()=>{abortLive("ضبط ناموفق بود؛ متن ثبت‌شده باقی می‌ماند.");recordError=true;finalizing=true;try{if(isRecording())recorder.stop()}catch{}releaseMic();recUI(false);setStatus("خطا در ضبط میکروفون");toast("ضبط ناموفق بود.")};
    recorder.onstop=async()=>{finalizing=true;await finishLive();releaseMic();recUI(false);setStatus(recordError?"خطا در ضبط":"در حال آماده‌سازی ضبط…");if(!recordCancelled&&!recordError){const mime=type||chunks[0]?.type||"audio/webm",ext=mime.includes("mp4")?"m4a":mime.includes("ogg")?"ogg":"webm";await attachFile(new File(chunks,"recording-"+new Date().toISOString().slice(0,19).replace(/:/g,"-")+"."+ext,{type:mime}),{fromRecording:true})}if(live?.finished&&currentFile){asrRetry={base:live.base,output:text.value,file:currentFile};lastTimedWords=live.words.slice()}live=null;finalizing=false;updateSave()};
    clearAudio();lastTimedWords=[];modeStatus("lidStatus","");modeStatus("liveStatus","");await setupLive(source);recorder.start();live?.node?.port.postMessage("start");recordElapsed=0;recordStart=performance.now();lastSample=0;liveLevels=Array(120).fill(0);dirty=true;updateSessionLabel();recUI(true);$("fileName").textContent="ضبط میکروفون";$("fileInfo").textContent="سیگنال زندهٔ میکروفون";setStatus("در حال ضبط");clock(0);frame=requestAnimationFrame(recordingLoop);
  }catch(e){abortLive("");live=null;releaseMic();recUI(false);setStatus(micError(e));toast(micError(e))}
  finally{pending=false;$("recordButton").disabled=false;updateSave()}
};
$("pauseRecord").onclick=()=>{if(isRec()){recordElapsed+=performance.now()-recordStart;recorder.pause();live?.node?.port.postMessage("pause");recUI(true,true);setStatus("ضبط مکث شده")}else if(recorder?.state==="paused"){recorder.resume();live?.node?.port.postMessage("start");recordStart=performance.now();recUI(true);setStatus("در حال ضبط")}};

function onText(){const active=text.value,t=active.trim(),words=t.match(/[\p{L}\p{N}\p{M}]+(?:[\u200c\u200d'’ـ][\p{L}\p{N}\p{M}]+)*/gu)||[];$("wordCount").textContent=fa(words.length)+" واژه";$("emptyState").style.display=text.hidden||text.value||document.activeElement===text?"none":"flex";$("copyButton").disabled=$("downloadButton").disabled=$("downloadDocx").disabled=!t;updateSave()}
text.oninput=()=>{smart?.originalChanged();onText();setDirty();if(!store.set("avazhe-draft",text.value)){toast("ذخیرهٔ پیش‌نویس ممکن نیست؛ متن را دانلود کن.")}};
text.onfocus=text.onblur=onText;
function copyOk(){const b=$("copyButton");b.classList.add("ok");b.innerHTML=icon("check")+"کپی شد";clearTimeout(copyTimer);copyTimer=setTimeout(()=>{b.classList.remove("ok");b.innerHTML=icon("copy")+"کپی متن"},1800)}
const activeText=()=>text.value;
const exportName=()=>'Avamat-Transcript';
$("copyButton").onclick=async()=>{try{await navigator.clipboard.writeText(activeText());copyOk();toast("متن کپی شد")}catch{const el=text;el.select();toast("کپی نشد؛ متن انتخاب شده را دستی کپی کن")}};
function downloadBlob(blob,filename){const a=document.createElement("a"),u=URL.createObjectURL(blob);a.href=u;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000)}
$("downloadButton").onclick=()=>downloadBlob(new Blob(["\ufeff"+activeText()],{type:"text/plain;charset=utf-8"}),exportName()+".txt");
$("downloadDocx").onclick=()=>{try{downloadBlob(createDocx(activeText(),smart?.currentLang()||selectedLang().value),exportName()+".docx")}catch(e){toast("Word ساخته نشد: "+e.message)}};

const makeId=()=>globalThis.crypto?.randomUUID?.()||Date.now()+"-"+Math.random().toString(36).slice(2);
function getHistory(){try{const h=JSON.parse(store.get("avazhe-history")||"[]");historyUnreadable=!Array.isArray(h);return Array.isArray(h)?h.map((x,i)=>({...x,id:x.id||"legacy-"+i+"-"+String(x.name),name:x.name||"جلسه",text:x.text??"",language:x.language||"",pack:x.pack||"",hasAudio:!!x.hasAudio})):[]}catch{historyUnreadable=true;return[]}}
function setHistory(h){if(historyUnreadable){toast("تاریخچهٔ قبلی خوانده نمی‌شود؛ برای جلوگیری از حذف آن، ذخیره نکردیم.");return false}if(!store.set("avazhe-history",JSON.stringify(h))){toast("ذخیرهٔ تاریخچه ممکن نیست؛ فضای مرورگر یا دسترسی ذخیره‌سازی را بررسی کن.");return false}renderHistory();return true}
function dbOpen(){return new Promise((resolve,reject)=>{if(!window.indexedDB)return reject(new Error("unsupported"));const req=indexedDB.open("avazhe-private-audio",1);req.onupgradeneeded=()=>req.result.createObjectStore("audio");req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(new Error("blocked"))})}
async function audioStore(id,method,file){const db=await dbOpen();try{return await new Promise((resolve,reject)=>{const tx=db.transaction("audio",method==="get"?"readonly":"readwrite"),s=tx.objectStore("audio"),r=method==="get"?s.get(id):method==="delete"?s.delete(id):s.put(file,id);let result;r.onsuccess=()=>{result=r.result};tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(tx.error||new Error("storage"))})}finally{db.close()}}
function selectedLang(){return select.selectedOptions[0]}
function langName(value,pack){return [...select.options].find(o=>o.value===value&&(!pack||o.dataset.pack===pack))?.textContent||"ثبت نشده"}
function renderHistory(){const h=getHistory(),q=$("historySearch").value.trim().toLocaleLowerCase(),matches=h.filter(x=>[x.name,x.text,langName(x.language,x.pack),x.date].join(" ").toLocaleLowerCase().includes(q));$("clearHistory").hidden=!h.length||historyUnreadable;$("historyList").innerHTML=historyUnreadable?'<div class="history-empty">تاریخچهٔ قبلی خوانده نمی‌شود. برای حفظ داده‌ها، هیچ موردی جایگزین نشده است.</div>':matches.length?matches.map(x=>`<div class="history-item"><span class="hist-icon">${icon("music")}</span><div class="history-main"><strong dir="auto">${esc(x.name)}</strong><small>${esc(x.date||"")} · ${esc(langName(x.language,x.pack))}${x.dur?" · "+duration(x.dur):""} · ${[x.hasAudio?"صوت":"",x.hasText??!!x.text?"متن":""].filter(Boolean).join(" و ")||"بدون محتوا"}</small></div><div class="history-actions"><button data-action="open" data-id="${esc(x.id)}">باز کردن</button><button data-action="rename" data-id="${esc(x.id)}">تغییر نام</button><button data-action="remove" data-id="${esc(x.id)}">حذف</button></div></div>`).join(""):`<div class="history-empty">${q?"جلسه‌ای با این جست‌وجو پیدا نشد.":"هنوز جلسه‌ای ذخیره نشده است."}</div>`}
function refreshStorageUI(){
 const supported=supportsFolder(window),mode=storageMode(supported,selectedFolder);
 $("chooseStorageFolder").hidden=!supported;
 $("chooseStorageFolder").textContent=mode==='folder'?"تغییر مسیر پوشه":"انتخاب مسیر پوشه";
 $("welcomeChoose").hidden=!supported;
 $("welcomeStorageDescription").textContent=supported?"جلسات در مرورگر ذخیره می‌شوند. برای داشتن نسخهٔ اضافی از متن و صوت، پوشه‌ای روی دستگاه انتخاب کنید. مدل‌ها در حافظهٔ مرورگر باقی می‌مانند.":"متن و صوت جلسات پس از ذخیره در حافظهٔ محلی مرورگر نگهداری می‌شوند؛ هیچ داده‌ای به سرور ارسال نمی‌شود. برای نگهداری نسخهٔ مستقل، خروجی ZIP بگیرید.";
 $("welcomeStorageStatus").textContent=mode==='folder'?"پوشهٔ انتخاب‌شده: "+selectedFolder.name:mode==='optional-folder'?"هنوز پوشه‌ای انتخاب نشده است.":"پاک کردن داده‌های سایت یا کمبود فضای دستگاه ممکن است جلسات را حذف کند.";
 $("historyStorageText").textContent=mode==='folder'?"جلسات در حافظهٔ مرورگر ذخیره می‌شوند و در صورت داشتن مجوز، در پوشهٔ انتخابی نیز کپی می‌شوند.":"جلسات در حافظهٔ محلی مرورگر ذخیره می‌شوند.";
 $("welcomeFinish").textContent=mode==='folder'?"شروع استفاده":supported?"ادامه بدون انتخاب پوشه":"شروع استفاده با ذخیره‌سازی محلی";
}
$("chooseStorageFolder").onclick=async()=>{try{const folder=await chooseFolder();if(folder){selectedFolder=folder;refreshStorageUI();toast("مسیر پوشه تغییر کرد؛ جلسات جدید در این پوشه نیز کپی می‌شوند.")}}catch(e){if(e.name!=="AbortError")toast("انتخاب پوشه ناموفق بود: "+e.message)}};
$("exportSessions").onclick=async()=>{if(historyUnreadable){toast("تاریخچه خوانده نمی‌شود.");return}const items=getHistory();if(!items.length){toast("جلسه‌ای برای خروجی گرفتن نیست.");return}const btn=$("exportSessions");btn.disabled=true;btn.textContent="در حال آماده‌سازی ZIP…";try{const zip=await sessionsZip(items,id=>audioStore(id,"get"));downloadBlob(zip,"Avamat-Sessions-"+new Date().toISOString().slice(0,10)+".zip");toast("فایل پشتیبان جلسات دریافت شد.")}catch(e){toast("تهیهٔ فایل پشتیبان ممکن نشد: "+e.message)}finally{btn.disabled=false;btn.textContent="خروجی همه جلسات (ZIP)"}};
if(supportsFolder(window))getFolder().then(handle=>{if(!selectedFolder)selectedFolder=handle;refreshStorageUI()}).catch(()=>refreshStorageUI());
$("historySearch").oninput=renderHistory;
$("saveAudio").onchange=$("saveText").onchange=updateSave;
$("saveSession").onclick=async()=>{
  if(busy())return;
  const saveAudio=!!currentFile&&$("saveAudio").checked,saveText=!!text.value.trim()&&$("saveText").checked;
  if(!saveAudio&&!saveText){toast("صوت یا متن را برای ذخیره انتخاب کن.");return}
  const old=getHistory(),existing=old.find(x=>x.id===currentId);
  if(historyUnreadable){toast("تاریخچهٔ قبلی خوانده نمی‌شود؛ داده‌ها دست‌نخورده باقی ماندند.");return}
  if(existing&&(existing.hasAudio&&!saveAudio||existing.text&&!saveText)&&!confirm("محتوای انتخاب‌نشده از این جلسهٔ ذخیره‌شده حذف می‌شود. ادامه بدهی؟"))return;
  const name=prompt("نام جلسه",sessionName||currentFile?.name||"جلسهٔ "+new Date().toLocaleDateString("fa-IR"));if(name===null||!name.trim())return;
  void requestLocalPersistence();saving=true;updateSave();const id=currentId||makeId();let audioChanged=false,priorAudio=null;
  try{
    if(existing?.hasAudio){priorAudio=await audioStore(id,"get");}
    if(saveAudio){await audioStore(id,"put",{blob:currentFile,name:currentFile.name,type:currentFile.type});audioChanged=true;}
    else if(existing?.hasAudio){await audioStore(id,"delete");audioChanged=true;}
    const lang=selectedLang(),recognized=lang.value==="auto"&&asrDetected?asrDetected:null;
    const entry={...existing,id,name:name.trim(),date:new Date().toLocaleString("fa-IR"),language:saveText&&smart?smart.source:recognized?.lang||lang.value,pack:saveText&&smart?smart.pack:recognized?.pack||lang.dataset.pack||"",smart:saveText?smart?.stateCopy():null,dur:saveAudio?Math.round(total):0,text:saveText?text.value:"",hasAudio:saveAudio,hasText:saveText};
    if(setHistory([entry,...old.filter(x=>x.id!==id)])){currentId=id;sessionName=entry.name;audioSaved=saveAudio;dirty=!!currentFile&&!saveAudio||!!text.value.trim()&&!saveText;updateSessionLabel();toast(saveAudio&&saveText?"صوت و متن در تاریخچه ذخیره شدند.":saveAudio?"فقط صوت در تاریخچه ذخیره شد.":"فقط متن در تاریخچه ذخیره شد.");if(supportsFolder(window)&&selectedFolder){try{await writeSession(selectedFolder,entry,saveAudio?{blob:currentFile,name:currentFile.name}:null);toast("جلسه در تاریخچه و پوشهٔ انتخابی ذخیره شد.")}catch(e){toast("جلسه در مرورگر ذخیره شد؛ کپی پوشه انجام نشد: "+e.message)}}}
    else if(audioChanged){if(priorAudio)await audioStore(id,"put",priorAudio);else await audioStore(id,"delete")}
  }catch(e){if(audioChanged)try{if(priorAudio)await audioStore(id,"put",priorAudio);else await audioStore(id,"delete")}catch{}toast("ذخیرهٔ جلسه ممکن نیست؛ فضا یا دسترسی مرورگر را بررسی کن.")}
  finally{saving=false;updateSave()}
};
function confirmDiscard(){if(busy()){toast("ابتدا عملیات جاری را تمام کن.");return false}return !dirty||confirm("این جلسه تغییرات یا صوت ذخیره‌نشده دارد. ادامه بدهی؟")}
function resetSession(){clearAudio();$("saveText").checked=true;text.value="";smart?.clear();store.set("avazhe-draft","");currentId=null;sessionName="";dirty=false;updateSessionLabel();onText()}
$("newSession").onclick=()=>{if(confirmDiscard()){resetSession();toast("جلسهٔ جدید آماده است")}};
$("clearText").onclick=()=>{
  if(busy()||!text.value)return;
  const previous=text.value,previousSmart=smart?.stateCopy();
  text.value="";lastTimedWords=[];smart?.originalChanged();store.set("avazhe-draft","");onText();setDirty();
  toast("متن پاک شد",()=>{text.value=previous;smart?.restore(previousSmart);smart?.persist();store.set("avazhe-draft",previous);onText();setDirty()});
};
$("historyList").onclick=async e=>{
  const b=e.target.closest("[data-action]");if(!b||busy())return;const h=getHistory(),item=h.find(x=>x.id===b.dataset.id);if(!item)return;
  if(b.dataset.action==="rename"){const n=prompt("نام جدید جلسه",item.name);if(n?.trim()&&setHistory(h.map(x=>x.id===item.id?{...x,name:n.trim()}:x))&&currentId===item.id){sessionName=n.trim();updateSessionLabel()}return}
  if(b.dataset.action==="remove"){if(!confirm("جلسه و صوت ذخیره‌شدهٔ آن حذف شوند؟"))return;try{if(item.hasAudio)await audioStore(item.id,"delete");if(setHistory(h.filter(x=>x.id!==item.id))&&currentId===item.id){currentId=null;setDirty()}}catch{toast("حذف صوت ذخیره‌شده ممکن نبود.")}return}
  if(!confirmDiscard())return;resetSession();currentId=item.id;sessionName=item.name;text.value=item.text;store.set("avazhe-draft",text.value);if(item.language)chooseLanguage(item.language,item.pack);smart?.restore(item.smart,item.language);smart?.persist();$("saveText").checked=item.hasText??!!item.text;onText();dirty=false;updateSessionLabel();location.hash="#studio";
  if(item.hasAudio){loading=true;updateSave();try{const saved=await audioStore(item.id,"get");if(!saved)throw new Error("missing");loading=false;await attachFile(new File([saved.blob],saved.name,{type:saved.type}),{restore:true})}catch{toast("صوت ذخیره‌شده در دسترس نیست.")}finally{loading=false;updateSave()}}
};
$("clearHistory").onclick=async()=>{if(busy()||!confirm("همهٔ جلسات، متن‌ها و صوت‌های ذخیره‌شده حذف شوند؟"))return;try{const h=getHistory();for(const x of h)if(x.hasAudio)await audioStore(x.id,"delete");if(setHistory([])&&currentId){currentId=null;setDirty()}}catch{toast("پاک کردن کامل صوت‌ها ممکن نبود.")}};
addEventListener("beforeunload",e=>{if(dirty||isRecording()||pending||finalizing||saving||asrBusy){e.preventDefault();e.returnValue=""}});
addEventListener("pagehide",e=>{if(!e.persisted){asrWorker?.terminate();lidWorker?.terminate()}releaseDownloadWakeLock();recordCancelled=true;if(live){live.failed=true;live.resolve?.()}try{if(isRecording())recorder.stop()}catch{}releaseMic()});

const opts=[...select.options],dialog=$("languageDialog"),wheel=$("languageWheel"),ROW=44;
let wheelOptions=[],wheelIndex=0,cycleCount=5,wheelLock=false;
const normalize=s=>String(s??"").normalize("NFKC").toLocaleLowerCase().replace(/ي/g,"ی").replace(/ك/g,"ک").replace(/[\u064e-\u065f]/g,"").trim();
const aliases={fa:"فارسی persian farsi",auto:"خودکار تشخیص زبان automatic detect",en:"انگلیسی english",ar:"عربی arabic",fr:"فرانسوی french",de:"آلمانی german",ru:"روسی russian",tr:"ترکی turkish",es:"اسپانیایی spanish",it:"ایتالیایی italian",pt:"پرتغالی portuguese",zh:"چینی chinese",ja:"ژاپنی japanese",ko:"کره ای korean",hi:"هندی hindi",ur:"اردو urdu",ku:"کردی kurdish",bn:"بنگالی bengali"};
const modelDescription=o=>o.value==="auto"?"زبان هنگام آماده‌سازی به‌صورت خودکار تشخیص داده می‌شود.":"";
function modelChoice(mark=false){const o=selectedLang();$("parallelLid").checked=o.value==="auto"||store.get("avamat-auto-check")==="1";$("parallelLid").closest("label").title=o.value==="auto"?"زبان اصلی گفتار به‌صورت خودکار انتخاب می‌شود.":"زبان گفتار هم‌زمان بررسی می‌شود؛ مدل انتخابی بدون تغییر می‌ماند.";modeStatus("lidStatus","");$("languageValue").textContent=o.textContent;modelCached=false;checkCached();store.set("avazhe-language",o.value);store.set("avazhe-language-pack",o.dataset.pack||"");if(asrPrepared&&(asrPrepared.selection!==o.value||asrPrepared.selectionPack!==(o.dataset.pack||"")))invalidateASR();if(mark){asrDetected=null;asrRetry=null;setDirty();renderEngineState("notReady")}updateSave()}
function chooseLanguage(value,pack="",mark=false){const o=opts.find(o=>o.value===value&&(!pack||o.dataset.pack===pack))||opts.find(o=>o.value==="fa");select.selectedIndex=o.index;modelChoice(mark)}
function setWheelSelection(index,scroll=false,behavior="auto"){
  const n=wheelOptions.length;if(!n)return;const len=n*cycleCount;index=Math.max(0,Math.min(len-1,index));wheelIndex=index;
  const prev=wheel.querySelector('[aria-selected="true"]');if(prev)prev.setAttribute("aria-selected","false");const row=wheel.children[index];if(row){row.setAttribute("aria-selected","true");wheel.setAttribute("aria-activedescendant",row.id)}
  $("wheelMeta").textContent=modelDescription(wheelOptions[index%n]);if(scroll)wheel.scrollTo({top:index*ROW,behavior});$("applyLanguage").disabled=false;
}
function buildWheel(preferred=selectedLang()){
  const q=normalize($("languageSearch").value);
  wheelOptions=opts.filter(o=>normalize([o.textContent,o.value,o.parentElement.label,aliases[o.value.split("-")[0]],o.dataset.pack].join(" ")).includes(q));
  cycleCount=wheelOptions.length===1?1:5;wheel.replaceChildren();if(!wheelOptions.length){const empty=document.createElement("div");empty.className="wheel-row empty-option";empty.textContent="زبانی پیدا نشد";wheel.append(empty);wheel.removeAttribute("aria-activedescendant");$("wheelMeta").textContent="عبارت دیگری جست‌وجو کن."; $("applyLanguage").disabled=true;return}
  const fragment=document.createDocumentFragment();for(let i=0;i<wheelOptions.length*cycleCount;i++){const o=wheelOptions[i%wheelOptions.length],row=document.createElement("div");row.className="wheel-row";row.id="wheel-option-"+i;row.setAttribute("role","option");row.setAttribute("aria-setsize",wheelOptions.length);row.setAttribute("aria-posinset",i%wheelOptions.length+1);row.setAttribute("aria-selected","false");row.dataset.index=i;const label=document.createElement("span");label.dir="auto";label.textContent=o.textContent;const size=document.createElement("small");size.textContent=o.dataset.size?fa(Number(o.dataset.size))+" MB":"—";row.append(label,size);fragment.append(row)}wheel.append(fragment);
  const local=Math.max(0,wheelOptions.indexOf(preferred));wheelLock=true;setWheelSelection(Math.floor(cycleCount/2)*wheelOptions.length+local,true);requestAnimationFrame(()=>{wheelLock=false});
}
wheel.addEventListener("scroll",()=>{if(wheelLock||!wheelOptions.length)return;const n=wheelOptions.length,max=n*cycleCount;let i=Math.max(0,Math.min(max-1,Math.round(wheel.scrollTop/ROW)));setWheelSelection(i);if(cycleCount>1&&(i<n||i>=max-n)){wheelLock=true;const offset=wheel.scrollTop-i*ROW;const mid=2*n+(i%n);wheel.scrollTop=mid*ROW+offset;setWheelSelection(mid);requestAnimationFrame(()=>{wheelLock=false})}});
wheel.onclick=e=>{const row=e.target.closest("[data-index]");if(row)setWheelSelection(+row.dataset.index,true)};
wheel.onkeydown=e=>{if(!wheelOptions.length||!["ArrowDown","ArrowUp","PageDown","PageUp","Home","End","Enter"," "].includes(e.key))return;e.preventDefault();if(e.key==="Enter"||e.key===" "){$("applyLanguage").click();return}const n=wheelOptions.length,local=wheelIndex%n,delta=e.key==="ArrowDown"?1:e.key==="ArrowUp"?-1:e.key==="PageDown"?5:-5;
  const next=e.key==="Home"?0:e.key==="End"?n-1:((local+delta)%n+n)%n;wheelLock=true;setWheelSelection(Math.floor(cycleCount/2)*n+next,true);requestAnimationFrame(()=>wheelLock=false)};
function closePicker(){dialog.close()}
$("languageTrigger").onclick=()=>{$("languageSearch").value="";dialog.showModal();$("languageTrigger").setAttribute("aria-expanded","true");buildWheel();wheel.focus()};
$("closeLanguage").onclick=closePicker;dialog.addEventListener("close",()=>{$("languageTrigger").setAttribute("aria-expanded","false");$("languageTrigger").focus()});dialog.addEventListener("click",e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closePicker()}});
$("languageSearch").oninput=()=>buildWheel();
$("languageSearch").onkeydown=e=>{if(e.key==="ArrowDown"){e.preventDefault();wheel.focus()}else if(e.key==="Enter"&&wheelOptions.length){e.preventDefault();$("applyLanguage").click()}};
$("applyLanguage").onclick=()=>{if(wheelOptions.length){const o=wheelOptions[wheelIndex%wheelOptions.length];chooseLanguage(o.value,o.dataset.pack||"",true);closePicker()}};
select.onchange=()=>modelChoice(true);

const engineStates={notReady:"",downloading:"در حال دریافت مدل",processing:"در حال تبدیل صوت",error:"خطای موتور",ready:"",cancelled:"تبدیل متوقف شد"};
function renderEngineState(state="notReady",percent=null,detail="",metrics=null){
  asrState=state;const text=detail||engineStates[state]||"";$("engineText").textContent=text;$("engineText").hidden=!text;
  $("engineProgress").hidden=!(asrBusy||state==="error");$("progressBar").hidden=state==="error";
  $("enginePanel").hidden=!(text||asrBusy||state==="error");
  $("enginePanel").dataset.state=state;
  $("enginePercent").hidden=!(asrBusy&&Number.isFinite(percent));
  $("enginePercent").textContent=Number.isFinite(percent)?fa(Math.round(Math.max(0,Math.min(100,percent))))+"٪":"";
  if(Number.isFinite(percent))$("progressBar").value=Math.max(0,Math.min(100,percent));else $("progressBar").removeAttribute("value");
  $("downloadMetrics").hidden=!(state==="downloading"&&asrBusy);
  $("backgroundDownloadHint").hidden=!(asrBusy&&asrPhase==="prepare");
  const mb=n=>(n/1048576).toFixed(1);
  $("downloadSize").textContent=metrics?mb(metrics.got)+(metrics.total===null?" MB":" / "+mb(metrics.total)+" MB"):"—";
  $("downloadSpeed").textContent=metrics&&metrics.speed>0?mb(metrics.speed)+" MB/s":"—";
  $("downloadEta").textContent=metrics&&Number.isFinite(metrics.eta)?fa(Math.ceil(metrics.eta))+" ثانیه":"—";
  $("retryEngine").hidden=state!=="error";$("retryEngine").disabled=asrBusy;
  $("cancelEngine").hidden=!asrBusy;$("cancelEngine").textContent=asrPhase==="prepare"?"لغو فعال‌سازی":asrPhase==="live"?"توقف تبدیل زنده (بدون توقف ضبط)":"توقف تبدیل";updateSave();
}
function makeText(words){return words.map((w,i)=>w.text==="\n"||w.text==="\n\n"?w.text:((i&&!w.join)?" ":"")+(w.text||"")).join("").trim()}
function outputASR(base,words){const transcript=makeText(words);text.value=base+(base.trim()&&transcript?"\n\n":"")+transcript;onText();setDirty();store.set("avazhe-draft",text.value)}
async function pcm16k(file){
  const AC=window.AudioContext||window.webkitAudioContext,Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  if(!AC||!Offline)throw new Error("مرورگر از Web Audio پشتیبانی نمی‌کند.");
  const ac=new AC();let buf;try{buf=await ac.decodeAudioData(await file.arrayBuffer())}finally{ac.close().catch(()=>{})}
  if(!buf.length||!buf.duration)throw new Error("صوت قابل خواندن نیست.");
  const off=new Offline(1,Math.ceil(buf.duration*16000),16000),source=off.createBufferSource();
  source.buffer=buf;source.connect(off.destination);source.start();return (await off.startRendering()).getChannelData(0).slice();
}

let downloadWakeLock=null,wakePending=false;
async function acquireDownloadWakeLock(){
  if(wakePending||downloadWakeLock||!asrBusy||asrPhase!=="prepare"||document.visibilityState!=="visible"||!navigator.wakeLock)return;
  wakePending=true;const job=asrJob;
  try{const lock=await navigator.wakeLock.request("screen");if(job!==asrJob||!asrBusy||asrPhase!=="prepare"||document.visibilityState!=="visible"){await lock.release();return}downloadWakeLock=lock;lock.addEventListener("release",()=>{if(downloadWakeLock===lock)downloadWakeLock=null});}catch{}finally{wakePending=false;if(job!==asrJob&&asrBusy&&asrPhase==="prepare")acquireDownloadWakeLock()}
}
function releaseDownloadWakeLock(){const lock=downloadWakeLock;downloadWakeLock=null;if(lock)lock.release().catch(()=>{})}
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")acquireDownloadWakeLock();else releaseDownloadWakeLock()});
addEventListener("pageshow",()=>acquireDownloadWakeLock());
function invalidateASR(){lidWorker?.terminate();lidWorker=null;modeStatus("lidStatus","");releaseDownloadWakeLock();asrJob++;asrWorker?.terminate();asrWorker=null;asrPrepared=null;asrBusy=false;asrPhase="";asrDetected=null}
function finishASR(state,detail){
  if(state==="error"||state==="cancelled")invalidateASR();else{asrBusy=false;asrPhase=""}
  smart?.endASR();text.readOnly=false;renderEngineState(state,null,detail);onText();
}
async function activateModel(){
  if(busy())return;
  const option=selectedLang(),isAuto=option.value==="auto",file=currentFile;
  if(isAuto&&!file){toast("برای فعال‌سازی تشخیص خودکار، ابتدا صوت را وارد کن.");return}
  if(modelReady())return;
  if(!await checkCached()&&!confirm((isAuto?"مدل تشخیص زبان و سپس مدل همان زبان":"مدل گفتار "+option.textContent+" (حدود "+fa(Number(option.dataset.size))+" مگابایت)")+" به همراه مدل نگارشی و تشخیص گفتار دانلود می‌شود.\nاین دانلود فقط یک بار انجام می‌شود؛ دفعه‌های بعد مدل از حافظهٔ مرورگر بارگذاری می‌شود."))return;
  navigator.storage?.persist?.().catch(()=>{});
  invalidateASR();const job=++asrJob;asrBusy=true;asrPhase="prepare";acquireDownloadWakeLock();renderEngineState("downloading",null,"آماده‌سازی مدل…");
  try{
    let pcm=null;if(isAuto)pcm=await pcm16k(file);if(job!==asrJob)return;
    const catalog=opts.filter(o=>o.dataset.pack).map(o=>({lang:o.value,pack:o.dataset.pack,name:o.textContent}));
    const w=asrWorker=new Worker(new URL("./speech-worker.js",document.baseURI));
    w.onerror=()=>{if(job===asrJob)finishASR("error","اجرای مدل ناموفق بود.")};
    w.onmessage=async e=>{
      if(job!==asrJob)return;const m=e.data;
      if(m.type==="status")renderEngineState(m.state,m.percent,m.detail,m.metrics);
      else if(m.type==="detected"){asrDetected={lang:m.lang,pack:m.pack};modeStatus("lidStatus","زبان: "+m.name+" · "+fa(Math.round(m.p*100))+"٪");}
      else if(m.type==="prepared"){asrPrepared={selection:option.value,selectionPack:option.dataset.pack||"",lang:m.lang,pack:m.pack,name:m.name,file:isAuto?file:null,threads:m.threads,live:m.live};asrBusy=false;asrPhase="";releaseDownloadWakeLock();renderEngineState("ready",null,"مدل گفتار آماده است.");showThreads(m.threads);checkCached();}
      else if(m.type==="error"){finishASR("error",m.detail);toast(m.detail)}
    };
    w.postMessage({type:"prepare",pcm,lang:option.value,pack:option.dataset.pack||"",name:option.textContent,catalog,maxThreads:requestedThreads()},pcm?[pcm.buffer]:[]);
  }catch(e){if(job===asrJob)finishASR("error",e.message||"فعال‌سازی ناموفق بود.")}
}
async function transcribe(retry=false){
  if(!currentFile||busy()||!modelReady())return;
  const file=currentFile,option=selectedLang(),job=++asrJob,words=[],prepared=asrPrepared;
  const base=asrRetry&&asrRetry.file===file&&asrRetry.output===text.value?asrRetry.base:text.value;
  asrBusy=true;asrPhase="convert";asrDetected=option.value==="auto"?{lang:prepared.lang,pack:prepared.pack}:null;smart?.beginASR(base);text.readOnly=true;renderEngineState("processing",null,"آماده‌سازی صوت برای تشخیص…");
  try{
    const pcm=await pcm16k(file);if(job!==asrJob)return;
    if(pcm.length<1600)throw new Error("صوت بسیار کوتاه است.");
    if(option.value!=="auto"&&$("parallelLid").checked)parallelDetect(pcm);
    const w=asrWorker;
    w.onerror=()=>{if(job===asrJob){asrRetry={base,output:text.value,file};finishASR("error","اجرای موتور ناموفق بود.")}};
    w.onmessage=e=>{
      if(job!==asrJob)return;const m=e.data;
      if(m.type==="status")renderEngineState(m.state,m.percent,m.detail,m.metrics);
      else if(m.type==="words"){words.push(...m.words);outputASR(base,words);smart?.asrUpdate(makeText(words),prepared.lang,prepared.pack)}
      else if(m.type==="done"){lastTimedWords=words.slice();const result=makeText(words);if(result){text.value=base+(base.trim()?"\n\n":"")+result;store.set("avazhe-draft",text.value)}else if(asrRetry||retry){text.value=base;onText();store.set("avazhe-draft",text.value)}asrRetry={base,output:text.value,file};finishASR("ready",result?"":"گفتار قابل تشخیص پیدا نشد.");toast(result?"متن آمادهٔ ویرایش است":"گفتار قابل تشخیص پیدا نشد.")}
      else if(m.type==="error"){asrRetry={base,output:text.value,file};finishASR("error",m.detail);toast(m.detail)}
    };
    w.postMessage({type:"transcribe",pcm},[pcm.buffer]);
  }catch(e){if(job===asrJob){asrRetry={base,output:text.value,file};finishASR("error",e.message||"تبدیل ناموفق بود.")}}
}
function catalogRows(){return opts.filter(o=>o.dataset.pack).map(o=>({lang:o.value,pack:o.dataset.pack,name:o.textContent}))}
function requestedThreads(){return $("multiCore").checked?4:1}
function showThreads(n){
  $("multiCore").closest("label").dataset.actual=String(n||1);
  $("multiCore").closest("label").title=n>1?"پردازش "+fa(n)+"‌هسته‌ای فعال است.":$("multiCore").checked?"در این مرورگر پردازش تک‌هسته‌ای استفاده می‌شود.":"پردازش تک‌هسته‌ای";
  if($("multiCore").checked&&n<=1)toast("پردازش چند‌هسته‌ای در این اجرا در دسترس نبود؛ تبدیل تک‌هسته‌ای ادامه دارد.");
}
function modeStatus(id,message){const el=$(id);el.textContent=message;el.hidden=!message}

function parallelDetect(pcm){
  lidWorker?.terminate();const w=lidWorker=new Worker(new URL("./speech-worker.js",document.baseURI));
  const clip=pcm.slice(0,960000);modeStatus("lidStatus","در حال تشخیص زبان…");
  const stop=()=>{w.terminate();if(lidWorker===w)lidWorker=null};
  w.onmessage=({data:m})=>{if(lidWorker!==w)return;if(m.type==="detected")modeStatus("lidStatus","زبان شنیده‌شده: "+m.name+" · "+fa(Math.round(m.p*100))+"٪");else if(m.type==="error"){ modeStatus("lidStatus","تشخیص زبان مطمئن نبود.");stop()}else if(m.type==="detectionDone")stop()};
  w.onerror=()=>{if(lidWorker===w){modeStatus("lidStatus","تشخیص زبان در دسترس نیست.");stop()}};
  w.postMessage({type:"detect",pcm:clip,catalog:catalogRows()},[clip.buffer]);
}
function joinPcm(chunks,limit=960000){const length=Math.min(limit,chunks.reduce((n,c)=>n+c.length,0)),out=new Float32Array(length);let n=0;for(const c of chunks){const t=c.subarray(0,length-n);out.set(t,n);n+=t.length;if(n===length)break}return out}
function abortLive(message){
  const l=live;if(!l)return;l.failed=true;l.node?.port.postMessage("pause");l.queue=[];l.resolve?.();l.flushResolve?.();
  if(l.owns){invalidateASR();text.readOnly=false;outputASR(l.base,l.words)}
  if(message)modeStatus("liveStatus",message);updateSave();
}
function liveSend(l){
  if(l!==live||l.failed||!l.ready||l.inflight)return;
  if(l.queue.length){const pcm=l.queue.shift();l.queued-=pcm.length;l.inflight=true;asrWorker.postMessage({type:"liveAudio",pcm},[pcm.buffer]);return}
  if(l.stopping&&!l.sentStop){l.sentStop=true;asrWorker.postMessage({type:"liveStop"})}
}
function handleLive(l,m){
  if(l!==live||l.failed)return;
  if(m.type==="status"){renderEngineState(m.state,m.percent,m.detail,m.metrics);return}
  if(m.type==="detected"){modeStatus("lidStatus","زبان: "+m.name+" · "+fa(Math.round(m.p*100))+"٪");return}
  if(m.type==="prepared"){asrPrepared={selection:"auto",selectionPack:"",lang:m.lang,pack:m.pack,name:m.name,file:null,threads:m.threads,live:m.live};showThreads(m.threads);startNative(l);return}
  if(m.type==="liveReady"){l.ready=true;modeStatus("liveStatus","تبدیل زنده فعال است");liveSend(l);return}
  if(m.type==="liveAck"){l.inflight=false;liveSend(l);return}
  if(m.type==="events"){
    for(const e of m.events){
      if(e.type==="commit"){l.words.push(...(e.words||[]));l.partial=[]}
      else if(e.type==="replace"){l.words=e.words||[];l.partial=[]}
      else if(e.type==="partial")l.partial=[...(e.open||[]),...(e.tail||[])];
      else if(e.type==="eou")modeStatus("liveStatus",e.p>.5?"پایان جمله شناسایی شد؛ ضبط ادامه دارد.":"مکث در گفتار؛ ضبط ادامه دارد.");
    }
    const draft=makeText([...l.words,...l.partial]);text.value=l.base+(l.base.trim()&&draft?"\n\n":"")+draft;onText();setDirty();store.set("avazhe-draft",l.base+(l.base.trim()&&l.words.length?"\n\n":"")+makeText(l.words));text.scrollTop=text.scrollHeight;return;
  }
  if(m.type==="liveDone"){l.finished=true;l.partial=[];outputASR(l.base,l.words);lastTimedWords=l.words.slice();asrBusy=false;asrPhase="";text.readOnly=false;renderEngineState("ready",null,"تبدیل زنده پایان یافت.");modeStatus("liveStatus","متن نهایی آمادهٔ ویرایش است.");l.resolve?.();return}
  if(m.type==="error")abortLive(m.detail+" ضبط صوت ادامه دارد؛ پس از پایان می‌توانی فایل را تبدیل کنی.");
}
function startNative(l){
  if(!asrPrepared?.live){abortLive("نسخهٔ موتور تبدیل زنده ندارد؛ فایل ضبط می‌شود.");return}
  asrWorker.postMessage({type:"liveStart"});
}
function autoLivePrepare(l){
  if(l.owns||l.failed)return;
  const pcm=joinPcm(l.queue);if(pcm.length<8000)return;
  invalidateASR();l.owns=true;asrBusy=true;asrPhase="live";text.readOnly=true;
  const w=asrWorker=new Worker(new URL("./speech-worker.js",document.baseURI));
  w.onmessage=({data})=>handleLive(l,data);w.onerror=()=>abortLive("خطای موتور زنده؛ ضبط صوت ادامه دارد.");
  w.postMessage({type:"prepare",lang:"auto",pcm,catalog:catalogRows(),maxThreads:requestedThreads()},[pcm.buffer]);
  modeStatus("liveStatus","در حال تشخیص زبان و آماده‌سازی مدل؛ ضبط ادامه دارد.");updateSave();
}
async function setupLive(source){
  if(!$("liveEnabled").checked){modeStatus("liveStatus","");return}
  const auto=selectedLang().value==="auto";
  if(!auto&&!modelReady()){toast("برای تبدیل زنده ابتدا مدل زبان را فعال کن.");return}
  if(!recordContext.audioWorklet||!window.AudioWorkletNode){modeStatus("liveStatus","تبدیل زنده در این مرورگر در دسترس نیست؛ ضبط فایل فعال است.");return}
  try{
    await recordContext.audioWorklet.addModule("./live-capture.js");
    const node=new AudioWorkletNode(recordContext,"avamat-capture"),mute=recordContext.createGain();mute.gain.value=0;source.connect(node);node.connect(mute).connect(recordContext.destination);
    const l=live={node,auto,base:text.value,words:[],partial:[],queue:[],queued:0,ready:false,inflight:false,owns:false,failed:false,finished:false,stopping:false};
    node.port.onmessage=({data:m})=>{
      if(m.done){l.flushResolve?.();return}if(l!==live||l.failed||!m.pcm)return;
      l.queue.push(m.pcm);l.queued+=m.pcm.length;
      if(l.queued>16000*120){abortLive("مدل آماده نشد یا پردازش عقب افتاد؛ فایل کامل ضبط می‌شود.");return}
      if(auto&&!l.owns&&l.queued>=16000*10)autoLivePrepare(l);
      if(!auto&&$("parallelLid").checked){l.lidChunks??=[];l.lidChunks.push(m.pcm.slice());const samples=l.lidChunks.reduce((n,c)=>n+c.length,0);if(samples>=160000&&!lidWorker){parallelDetect(joinPcm(l.lidChunks));l.lidChunks=[]}else if(samples>=480000){l.lidChunks=l.lidChunks.slice(-30)}}
      liveSend(l);
    };
    if(!auto){l.owns=true;asrBusy=true;asrPhase="live";text.readOnly=true;asrWorker.onmessage=({data})=>handleLive(l,data);asrWorker.onerror=()=>abortLive("خطای موتور زنده؛ ضبط صوت ادامه دارد.");startNative(l)}
    else modeStatus("liveStatus","پس از چند ثانیه گفتار، زبان به‌صورت خودکار شناسایی می‌شود.");
  }catch(e){modeStatus("liveStatus","راه‌اندازی تبدیل زنده ممکن نبود؛ ضبط صوت همچنان فعال است.");if(live)abortLive("")}
}
async function flushCapture(){const l=live;if(!l||l.failed)return;await new Promise(resolve=>{const t=setTimeout(resolve,700);l.flushResolve=()=>{clearTimeout(t);resolve()};l.node.port.postMessage("stop")})}
async function finishLive(){
  const l=live;if(!l||l.failed)return;
  if(l.auto&&!l.owns)autoLivePrepare(l);
  if(!l.auto&&$("parallelLid").checked&&!lidWorker&&l.lidChunks?.reduce((n,c)=>n+c.length,0)>=16000){parallelDetect(joinPcm(l.lidChunks));l.lidChunks=[]}
  if(!l.owns){modeStatus("liveStatus","گفتار کافی برای تبدیل زنده وجود نداشت.");return}
  l.stopping=true;liveSend(l);
  await new Promise(resolve=>{const t=setTimeout(()=>{abortLive("زمان انتظار تبدیل پایان یافت؛ فایل صوتی محفوظ است.");resolve()},180000);l.resolve=()=>{clearTimeout(t);resolve()};if(l.finished||l.failed)l.resolve()});
}
function subtitleTime(n){const ms=Math.max(0,Math.round(n*1000));return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(v=>String(v).padStart(2,"0")).join(":")+","+String(ms%1000).padStart(3,"0")}
$("downloadSrt").onclick=()=>{
  const timed=lastTimedWords.filter(w=>Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>=w.start&&w.text.trim());if(!timed.length)return;
  const groups=[];for(let i=0;i<timed.length;i+=8){const a=timed.slice(i,i+8);groups.push((groups.length+1)+"\n"+subtitleTime(a[0].start)+" --> "+subtitleTime(a.at(-1).end)+"\n"+makeText(a))}
  const url=URL.createObjectURL(new Blob([groups.join("\n\n")+"\n"],{type:"application/x-subrip;charset=utf-8"})),a=document.createElement("a");a.href=url;a.download="avamat.srt";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$("activateModel").onclick=activateModel;
$("convertButton").onclick=()=>transcribe(false);
$("retryEngine").onclick=()=>modelReady()?transcribe(true):activateModel();
$("cancelEngine").onclick=()=>{if(asrPhase==="live"){abortLive("تبدیل زنده متوقف شد؛ ضبط صوت مستقل است.");renderEngineState("cancelled",null,"تبدیل زنده متوقف شد.");return}finishASR("cancelled","عملیات متوقف شد.");toast("عملیات متوقف شد")};
renderEngineState();

function route(){const isHistory=location.hash==="#history";$("hero").hidden=$("studio").hidden=isHistory;$("history").hidden=!isHistory;document.querySelectorAll("nav a").forEach(a=>{const active=a.hash===(isHistory?"#history":"#studio");a.classList.toggle("nav-active",active);if(active)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current")});if(isHistory)renderHistory();window.scrollTo(0,0);if(!isHistory)requestAnimationFrame(drawWave)}
addEventListener("hashchange",route);
document.querySelector(".brand").href="#studio";

let depth=0;const drag=on=>document.body.classList.toggle("dragging",on),hasFiles=e=>Array.from(e.dataTransfer?.types||[]).includes("Files");
addEventListener("dragenter",e=>{if(hasFiles(e)){e.preventDefault();depth++;drag(true)}});
addEventListener("dragleave",e=>{if(hasFiles(e)&&--depth<=0){depth=0;drag(false)}});
addEventListener("dragover",e=>{if(hasFiles(e)){e.preventDefault();e.dataTransfer.dropEffect="copy"}});
addEventListener("drop",e=>{if(!hasFiles(e))return;e.preventDefault();depth=0;drag(false);const file=e.dataTransfer.files[0];if(file){if(location.hash==="#history")location.hash="#studio";attachFile(file)}});
addEventListener("blur",()=>{depth=0;drag(false)});
$("uploadLabel").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();$("audioFile").click()}};
$("audioFile").onchange=e=>{const file=e.target.files[0];e.target.value="";attachFile(file)};
addEventListener("keydown",e=>{if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.repeat||dialog.open||location.hash==="#history"||e.target.closest?.("textarea,select,input,button,a,label,[contenteditable],[role=slider],[role=listbox]"))return;if(e.code==="KeyR"){e.preventDefault();$("recordButton").click()}if(e.code==="Space"&&!$("playButton").disabled){e.preventDefault();$("playButton").click()}});
function theme(dark){document.body.classList.toggle("dark",dark);$("themeToggle").setAttribute("aria-pressed",dark);document.querySelector('meta[name="theme-color"]').content=dark?"#081321":"#edf3fa";$("themeToggle").innerHTML=icon(dark?"sun":"moon");drawWave()}
$("themeToggle").onclick=()=>{const d=!document.body.classList.contains("dark");store.set("avazhe-dark",d?"1":"0");theme(d)};

const deck=document.querySelector(".deck");
deck.addEventListener("pointermove",e=>{const r=deck.getBoundingClientRect();deck.style.setProperty("--mx",e.clientX-r.left+"px");deck.style.setProperty("--my",e.clientY-r.top+"px")});

chooseLanguage(store.get("avazhe-language")||"fa",store.get("avazhe-language-pack")||"");
text.value=store.get("avazhe-draft")||"";dirty=!!text.value;updateSessionLabel();
smart=setupTextTools({original:text,store,getLanguage:selectedLang,getBusy:ordinaryBusy,onChange:()=>{setDirty();onText()},toast});smart.loadDraft();
const pref=store.get("avazhe-dark");theme(pref?pref==="1":matchMedia("(prefers-color-scheme: dark)").matches);
new ResizeObserver(drawWave).observe(canvas);onText();renderHistory();playLabel();route();

$("liveEnabled").checked=store.get("avamat-live")!=="0";
$("multiCore").checked=store.get("avamat-multicore")==="1";
$("liveEnabled").onchange=()=>{store.set("avamat-live",$("liveEnabled").checked?"1":"0");modeStatus("liveStatus","")};
$("parallelLid").onchange=()=>{
  store.set("avamat-auto-check",$("parallelLid").checked?"1":"0");
  if(!$("parallelLid").checked){lidWorker?.terminate();lidWorker=null;modeStatus("lidStatus","")}
};
$("multiCore").onchange=async()=>{
  const enabled=$("multiCore").checked;
  store.set("avamat-multicore",enabled?"1":"0");
  const hadModel=!!asrPrepared;
  if(hadModel){invalidateASR();renderEngineState("notReady");checkCached()}
  $("multiCore").closest("label").removeAttribute("data-actual");
  if(enabled&&!window.crossOriginIsolated){

    if(navigator.serviceWorker?.controller&&!busy()&&!dirty&&!currentFile){
      location.reload();return;
    }
    toast("در اجرای فعلی در صورت عدم پشتیبانی، پردازش تک‌هسته‌ای خواهد بود.");
  }
  if(hadModel&&!busy())await activateModel();
};
if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
updateSave();

const welcome=$("welcomeDialog");
function welcomeStep(second){document.querySelectorAll('.welcome-info').forEach(el=>el.hidden=second);$("welcomeNext").hidden=second;$("welcomeStorage").hidden=!second;welcome.setAttribute('aria-label',second?'انتخاب محل ذخیره‌سازی':'حریم خصوصی و پردازش محلی');if(second)$("welcomeFinish").focus();else $("welcomeNext").focus();}
$("welcomeNext").onclick=()=>welcomeStep(true);
$("welcomeBack").onclick=()=>welcomeStep(false);
$("welcomeChoose").onclick=async()=>{try{const folder=await chooseFolder();if(folder){selectedFolder=folder;refreshStorageUI();}}catch(e){if(e.name!=="AbortError")$("welcomeStorageStatus").textContent="انتخاب پوشه ناموفق بود: "+e.message;}};
$("welcomeFinish").onclick=()=>{void requestLocalPersistence();store.set("avamat-welcomed-3","1");welcome.close();};
welcome.addEventListener('cancel',e=>e.preventDefault());
refreshStorageUI();
if(!store.get("avamat-welcomed-3")){welcome.showModal();welcomeStep(false);}
