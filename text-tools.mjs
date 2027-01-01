const $=id=>document.getElementById(id),KEY='avamat-draft-v1';
export function setupTextTools({original,store,getLanguage,onChange}){
  let source='',pack='';
  const stateCopy=()=>({source,sourcePack:pack});
  const persist=()=>{store.set(KEY,JSON.stringify(stateCopy()))};
  function refresh(){}
  function restore(s,legacy=''){s=s&&typeof s==='object'?s:{};source=typeof s.source==='string'?s.source:legacy==='auto'?'':legacy;pack=s.sourcePack||'';refresh()}
  return{
    get source(){return source},get pack(){return pack},
    currentLang:()=>source||getLanguage().value,refresh,restore,stateCopy,persist,
    loadDraft(){let d=null;try{d=JSON.parse(store.get(KEY)||'null')}catch{}restore(d)},
    originalChanged(){if(!original.value.trim())source='';persist();refresh()},
    beginASR(){},
    asrUpdate(text,lang,p){source=lang==='auto'?'':lang;pack=p||'';persist()},
    endASR(){},
    clear(){source=pack='';persist();refresh()}
  };
}
