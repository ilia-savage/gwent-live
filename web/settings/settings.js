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
        ?(prefs.isShared(name)?t('Сохраняю настройки камеры на сервере…','Saving camera settings to the server…'):t('Настройки сохранены.','Settings saved.'))
        :t('Не удалось сохранить настройки на устройстве.','Could not save settings on this device.');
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
    status.textContent=event.detail.saved===false?t('Нет связи: изменения сохранены на устройстве и ожидают синхронизации.','Offline: changes are saved on this device and waiting to sync.'):t('Настройки камеры синхронизированы.','Camera settings synced.');
  });
  const profile=document.getElementById('reference-profile');
  if(role!=='players'){
    prefs.referenceProfile().then(value=>{
      profile.value=value;
      document.getElementById('reference-profile-setting').hidden=false;
    }).catch(()=>{});
    profile.onchange=async()=>{
      profile.disabled=true;
      try{
        profile.value=await prefs.referenceProfile(profile.value);
        status.textContent=t('Пакет выбран. Индекс камеры обновляется.','Reference pack selected. The camera index is updating.');
      }catch{
        status.textContent=t('Не удалось выбрать пакет эталонов.','Could not select the reference pack.');
        try{profile.value=await prefs.referenceProfile();}catch{}
      }finally{profile.disabled=false;}
    };
  }
})(globalThis);
