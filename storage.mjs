const DB='avamat-folder-permission',STORE='settings',KEY='selected-folder';
const cleanName=value=>String(value||'session').replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').replace(/^\.+|\.+$/g,'').trim().slice(0,90)||'session';
function openDB(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function remember(handle){const db=await openDB();try{await new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(handle,KEY);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
export async function getFolder(){if(!('indexedDB' in globalThis))return null;const db=await openDB();try{return await new Promise((resolve,reject)=>{const r=db.transaction(STORE).objectStore(STORE).get(KEY);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}finally{db.close();}}
export function supportsFolder(env=globalThis){return env.isSecureContext===true&&typeof env.showDirectoryPicker==='function';}
export async function requestLocalPersistence(storage=globalThis.navigator?.storage){try{if(await storage?.persisted?.())return true;return (await storage?.persist?.())===true;}catch{return false;}}
export function storageMode(supported,folder){return supported&&folder?'folder':supported?'optional-folder':'browser';}
export async function chooseFolder(){if(!supportsFolder(window))return null;const handle=await window.showDirectoryPicker({mode:'readwrite',id:'avamat-sessions'});await remember(handle);return handle;}
export async function disconnectFolder(){await remember(null);}
export async function writeSession(folder,entry,audio){const status=await folder.queryPermission({mode:'readwrite'});if(status!=='granted'){const requested=await folder.requestPermission({mode:'readwrite'});if(requested!=='granted')throw new Error('اجازهٔ نوشتن در پوشه صادر نشد.');}
 const base=cleanName(entry.name)+'-'+cleanName(entry.id);const files=[];
 const meta={id:entry.id,name:entry.name,date:entry.date,language:entry.language,pack:entry.pack,duration:entry.dur,hasText:!!entry.hasText,hasAudio:!!entry.hasAudio};
 files.push([base+'.json',new Blob([JSON.stringify(meta,null,2)],{type:'application/json'})]);
 if(entry.hasText)files.push([base+'.txt',new Blob(['\ufeff'+entry.text],{type:'text/plain;charset=utf-8'})]);
 if(entry.hasAudio&&audio?.blob)files.push([base+'-'+cleanName(audio.name||'audio.webm'),audio.blob]);
 for(const [name,blob] of files){const handle=await folder.getFileHandle(name,{create:true});const w=await handle.createWritable();await w.write(blob);await w.close();}return files.length;
}
const enc=new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let n=0;n<8;n++)i=i&1?0xEDB88320^(i>>>1):i>>>1;return i>>>0;});
const crc32=arr=>{let c=0xffffffff;for(const b of arr)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
function header(size){const a=new Uint8Array(size),v=new DataView(a.buffer);return{a,u16:(at,n)=>v.setUint16(at,n,true),u32:(at,n)=>v.setUint32(at,n,true)}}
export async function sessionsZip(items,readAudio){const parts=[],central=[];let offset=0,totalCentral=0;let count=0;
 async function add(name,blob){const filename=enc.encode(name),data=new Uint8Array(await blob.arrayBuffer()),crc=crc32(data),local=header(30),head=header(46);local.u32(0,0x04034b50);local.u16(4,20);local.u16(6,0x0800);local.u32(14,crc);local.u32(18,data.length);local.u32(22,data.length);local.u16(26,filename.length);parts.push(local.a,filename,data);head.u32(0,0x02014b50);head.u16(4,20);head.u16(6,20);head.u16(8,0x0800);head.u32(16,crc);head.u32(20,data.length);head.u32(24,data.length);head.u16(28,filename.length);head.u32(42,offset);central.push(head.a,filename);offset+=30+filename.length+data.length;totalCentral+=46+filename.length;count++;}
 for(const entry of items){const prefix=cleanName(entry.name)+'-'+cleanName(entry.id);await add(prefix+'.json',new Blob([JSON.stringify({name:entry.name,date:entry.date,language:entry.language,pack:entry.pack,duration:entry.dur,hasText:!!entry.hasText,hasAudio:!!entry.hasAudio},null,2)]));if(entry.hasText)await add(prefix+'.txt',new Blob(['\ufeff'+entry.text]));if(entry.hasAudio){const audio=await readAudio(entry.id);if(audio?.blob)await add(prefix+'-'+cleanName(audio.name||'audio.webm'),audio.blob);}}
 const end=header(22);end.u32(0,0x06054b50);end.u16(8,count);end.u16(10,count);end.u32(12,totalCentral);end.u32(16,offset);return new Blob([...parts,...central,end.a],{type:'application/zip'});
}
