/* Shared-memory helper adapted from TinyASR upstream web demo, Apache-2.0. */
self.onmessage=({data:w})=>{
  const e=new WebAssembly.Instance(w.mod,{env:{memory:w.memory,now:()=>performance.now()/1000,parallel_for:()=>{throw Error("nested parallel step")}}}).exports;
  e.__stack_pointer.value=w.top;e.__wasm_init_tls(w.tls);
  const ctl=w.ctl,run=e.tinyasr_web_task;let seen=0;postMessage("ready");
  for(;;){
    while(Atomics.load(ctl,0)===seen)Atomics.wait(ctl,0,seen);
    seen=Atomics.load(ctl,0);
    for(;;){const i=Atomics.add(ctl,2,1);if(i>=ctl[1])break;run(ctl[4],ctl[5],i)}
    Atomics.add(ctl,3,1);Atomics.notify(ctl,3);
  }
};
