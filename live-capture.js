class AvamatCapture extends AudioWorkletProcessor {
  constructor(){super();this.active=false;this.sum=0;this.weight=0;this.phase=0;this.out=new Float32Array(5120);this.n=0;
    this.port.onmessage=({data})=>{if(data==="start")this.active=true;else if(data==="pause"){this.active=false;this.flush()}else if(data==="stop"){this.active=false;this.flush();this.port.postMessage({done:true})}};
  }
  flush(){if(this.n){const pcm=this.out.slice(0,this.n);this.port.postMessage({pcm},[pcm.buffer]);this.n=0}}
  process(inputs){if(!this.active)return true;const ch=inputs[0];if(!ch?.length)return true;
    const ratio=sampleRate/16000;
    for(let i=0;i<ch[0].length;i++){
      let v=0;for(const c of ch)v+=c[i]/ch.length;
      let left=1;while(left>1e-9){const take=Math.min(left,ratio-this.phase);this.sum+=v*take;this.weight+=take;this.phase+=take;left-=take;
        if(this.phase>=ratio-1e-9){this.out[this.n++]=this.sum/this.weight;this.phase=this.sum=this.weight=0;if(this.n===this.out.length)this.flush()}}
    }return true
  }
}
registerProcessor("avamat-capture",AvamatCapture);
