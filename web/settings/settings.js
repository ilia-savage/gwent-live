(function(root){
  'use strict';
  const prefs=root.GwentPreferences,t=root.GwentLocale.text;
  const layout=document.getElementById('field-layout');
  const layoutPreview=root.GwentLayoutPicker.attach(layout,prefs.get('field-layout'));
  const status=document.getElementById('settings-status');
  const back=document.getElementById('settings-back');
  const role=document.documentElement.dataset.phoneRole;
  if(role==='camera')for(const button of document.querySelectorAll('[data-match-audio]'))button.hidden=true;
  const from=new URLSearchParams(location.search).get('from');
  const screens={game:'index.html',camera:'camera.html',players:'players.html',cards:'cards.html'};
  const originPage=role||from;
  back.href='./'+(Object.hasOwn(screens,originPage)?screens[originPage]:screens.game);
  const pair=document.getElementById('settings-pair');
  if(root.GwentDesktop?.connectPhone){
    pair.hidden=false;
    pair.onclick=async()=>{
      try{await root.GwentDesktop.connectPhone(document.documentElement.lang);}
      catch(error){status.textContent=error.message;}
    };
  }
  const volumeValue=document.getElementById('sound-volume-value');
  function updateVolume(){volumeValue.value=prefs.get('sound-volume')+'%';}
  for(const input of document.querySelectorAll('[data-preference]')){
    const name=input.dataset.preference,checkbox=input.type==='checkbox';
    if(input!==layout)input[checkbox?'checked':'value']=prefs.get(name);
    input.addEventListener(input.type==='range'?'input':'change',()=>{
      status.textContent=prefs.set(name,input[checkbox?'checked':'value'])
        ?(prefs.isShared(name)?t("Saving camera settings to the server…"):t("Settings saved."))
        :t("Could not save settings on this device.");
      if(name==='sound-volume')updateVolume();
    });
  }
  updateVolume();
  root.addEventListener('gwent-preferences',event=>{
    for(const input of document.querySelectorAll('[data-preference]')){
      const name=input.dataset.preference;
      if(input===layout||!prefs.isShared(name)||document.activeElement===input)continue;
      input[input.type==='checkbox'?'checked':'value']=prefs.get(name);
    }
    const selected=prefs.get('field-layout');
    if(layout.value!==selected)layoutPreview.selectLayout(selected);
    if(event.detail.referenceProfile&&event.detail.referenceProfile!=='all'&&!document.getElementById('reference-profile').disabled)document.getElementById('reference-profile').value=event.detail.referenceProfile;
    updateRetailArt();
    status.textContent=event.detail.saved===false?t("Offline: changes are saved on this device and waiting to sync."):t("Camera settings synced.");
  });
  const profile=document.getElementById('reference-profile');
  const retailArt=document.getElementById('retail-art');
  const retailStatus=document.getElementById('retail-art-status');
  let statusRequest=0,refreshStatus;
  async function updateRetailArt(){
    clearTimeout(refreshStatus);
    const request=++statusRequest;
    retailArt.disabled=profile.disabled||profile.value!=='en';
    if(retailArt.disabled||!retailArt.checked||role==='players'){
      retailStatus.hidden=true;
      return;
    }
    try{
      const response=await fetch('/api/health',{cache:'no-store'});
      if(!response.ok)return;
      const health=await response.json();
      if(request!==statusRequest)return;
      retailStatus.hidden=false;
      if(health.indexState==='error'){
        retailStatus.textContent=t("Index rebuild failed. Retry on the Cards page.");
        return;
      }
      const preparing=health.indexState==='building'||health.referenceProfile!=='en'||(health.retailIllustrations&&!health.retailArtReady);
      if(preparing)refreshStatus=setTimeout(updateRetailArt,2000);
      retailStatus.textContent=preparing
        ?t("The recognition index is updating. You can set up your camera now.")
        :health.retailIllustrations?t("Retail illustrations loaded: {count}.",{count:health.retailIllustrations})
        :health.references?t("Using illustration areas from your reference photos.")
        :t("No references are ready yet. Import a ZIP so the camera can recognize cards.");
    }catch{if(request===statusRequest)retailStatus.hidden=true;}
  }
  retailArt.addEventListener('change',updateRetailArt);
  if(role!=='players'){
    prefs.referenceProfile().then(value=>{
      profile.value=value;
      document.getElementById('reference-profile-setting').hidden=false;
      document.getElementById('retail-art-setting').hidden=false;
      updateRetailArt();
    }).catch(()=>{});
    profile.onchange=async()=>{
      profile.disabled=true;updateRetailArt();
      try{
        profile.value=await prefs.referenceProfile(profile.value);
        status.textContent=t("Reference pack selected. The camera index is updating.");
      }catch{
        status.textContent=t("Could not select the reference pack.");
        try{profile.value=await prefs.referenceProfile();}catch{}
      }finally{profile.disabled=false;updateRetailArt();}
    };
  }
})(globalThis);
