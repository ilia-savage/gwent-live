(function(root){
  'use strict';
  const language=root.document?.documentElement?.lang||'en';
  const useArtwork=!['en','ru'].includes(language);
  const defaults={
    'play-mode':'camera',
    'camera-device':root.GwentDesktop?.connectPhone?'phone':'current',
    'field-layout':'classic',
    'recognition-resolution':'960',
    'vision-fps':'15',
    'vision-align':true,
    'zones-auto':true,
    'retail-art':useArtwork,
    'vision-threshold':28,
    'tracking-sound':true,
    'sound-volume':65,
    'voice-language':'auto',
    'setup-complete':false
  };
  const choices={
    'play-mode':['manual','camera'],
    'camera-device':['current','phone'],
    'field-layout':root.GwentFieldLayouts.ids(),
    'recognition-resolution':['960','720'],
    'vision-fps':['10','15','30'],
    'voice-language':['auto','ru','en','off']
  };
  const ranges={'vision-threshold':[15,65],'sound-volume':[0,100]};
  const current=new Map();
  const shared=new Set(['field-layout','recognition-resolution','vision-fps','vision-align','zones-auto','vision-threshold','tracking-sound','retail-art']);
  const pending=new Map();let syncing=false,writing=null,serial=0,lastProfile;
  const canSync=typeof root.fetch==='function'&&typeof root.setInterval==='function'&&root.document?.documentElement?.dataset?.phoneRole!=='players'&&!/(__Host-gwent_mode=players)/.test(root.document?.cookie||'');
  // Only an intentional language selection should update an already configured table.
  const languageKey='gwent-pending-recognition-language';
  if(canSync)root.document?.querySelector?.('#ui-language')?.addEventListener('change',event=>{
    try{root.sessionStorage.setItem(languageKey,event.target.value);}catch{}
  },true);
  function notify(detail){if(root.dispatchEvent&&root.CustomEvent)root.dispatchEvent(new root.CustomEvent('gwent-preferences',{detail}));}
  function applyRemote(result){
    const changed=[];
    for(const [key,value] of Object.entries(result.settings||{}))if(shared.has(key)&&!pending.has(key)){
      const next=validate(key,value);if(get(key)!==next)changed.push(key);
      try{root.localStorage.setItem('gwent-'+key,String(next));current.delete(key);}catch{current.set(key,next);}
    }
    if(lastProfile!==result.referenceProfile){lastProfile=result.referenceProfile;changed.push('reference-profile');}
    if(changed.length)notify({changed,referenceProfile:lastProfile,saved:true});
  }
  async function requestSettings(options){const response=await root.fetch('/api/camera-settings',options||{cache:'no-store'});if(!response.ok)throw new Error('Camera settings sync failed');return response.json();}
  function flush(){
    if(!canSync||syncing)return Promise.resolve();if(writing)return writing;
    writing=(async()=>{while(pending.size){const batch=new Map(pending),settings=Object.fromEntries([...batch].map(([key,item])=>[key,item.value]));
      const result=await requestSettings({method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({settings})});
      for(const [key,item] of batch)if(pending.get(key)?.serial===item.serial)pending.delete(key);
      applyRemote(result);notify({changed:[],referenceProfile:result.referenceProfile,saved:true});
    }})().catch(()=>{notify({changed:[],saved:false});}).finally(()=>{writing=null;});return writing;
  }
  async function sync(){
    if(!canSync||syncing||writing)return;syncing=true;
    try{let result=await requestSettings();
      let selected=false;
      try{selected=root.sessionStorage.getItem(languageKey)===language;}catch{}
      if(selected||[...shared].some(key=>!Object.hasOwn(result.settings||{},key))){
        const settings=Object.fromEntries([...shared].map(key=>[key,key==='retail-art'?useArtwork:get(key)]));
        const recognitionDefault=useArtwork?'international':language;
        result=await requestSettings({method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({seed:true,settings,recognitionDefault,selected})});
        if(selected)try{root.sessionStorage.removeItem(languageKey);}catch{}
      }
      applyRemote(result);
    }catch{notify({changed:[],saved:false});}finally{syncing=false;void flush();}
  }

  function validate(name,value){
    const fallback=name==='field-layout'&&root.document?.documentElement?.lang!=='ru'
      ?'retail-2025':defaults[name];
    if(choices[name])return choices[name].includes(String(value))?String(value):fallback;
    if(ranges[name]){
      const [min,max]=ranges[name],number=Number(value);
      return value==null||!Number.isFinite(number)?fallback:Math.max(min,Math.min(max,number));
    }
    return value==null?fallback:value===true||value==='true';
  }
  function get(name){
    if(current.has(name))return current.get(name);
    let value=null;
    try{value=root.localStorage.getItem('gwent-'+name);}catch{}
    return validate(name,value);
  }
  function set(name,value){
    const next=validate(name,value);
    let saved=true;try{root.localStorage.setItem('gwent-'+name,String(next));current.delete(name);}
    catch{current.set(name,next);saved=false;}
    if(shared.has(name)&&canSync){pending.set(name,{value:next,serial:++serial});void flush();}
    return saved;
  }
  // Only physical editions belong in the shared reference setting.
  function suggestReferenceProfile(layoutProfile){
    return referenceProfile(useArtwork?'en':root.GwentCatalogView.deck(layoutProfile,language),true);
  }
  async function referenceProfile(profile,seed=false){
    await ready;
    if(profile==='all')return suggestReferenceProfile();
    const response=await fetch('/api/cards/reference-profile',profile===undefined?{cache:'no-store'}:{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({profile,seed})
    });
    if(!response.ok)throw new Error('Could not access the reference profile');
    const result=await response.json();
    if(profile===undefined&&result.profile==='all')return suggestReferenceProfile();
    return result.profile;
  }
  const ready=canSync?sync():Promise.resolve();
  root.GwentPreferences={get,set,referenceProfile,suggestReferenceProfile,sync,ready,flush:async()=>{await ready;await flush();},isShared:name=>shared.has(name)};
  if(canSync){root.setInterval(()=>pending.size?flush():sync(),3000);root.addEventListener?.('pageshow',()=>void sync());}
})(globalThis);
