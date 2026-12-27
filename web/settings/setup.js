(function(root){
  'use strict';
  const $=id=>document.getElementById(id);
  const t=root.GwentLocale.text;
  const prefs=root.GwentPreferences;
  const packs=root.GwentPacks;

  function attach({hasMatch,hasLocalMatch,startMatch,onComplete}){
    const wizard=$('first-setup'),game=$('game-content'),controls=$('game-controls');
    const panels=[...wizard.querySelectorAll('[data-setup-panel]')];
    const next=$('first-setup-next'),back=$('first-setup-back'),skip=$('first-setup-skip');
    const layout=$('setup-field-layout'),device=$('setup-camera-device'),status=$('first-setup-status');
    const modes=[...wizard.querySelectorAll('[name=setup-play-mode]')];
    const usesCamera=()=>modes.some(option=>option.value==='camera'&&option.checked);
    const referencePack=$('setup-reference-pack'),referenceStatus=$('setup-reference-status'),readiness=$('setup-reference-readiness');
    let step=0,checkingReferences=false,profilesAvailable=false;
    for(const mode of modes)mode.checked=mode.value===prefs.get('play-mode');
    const layoutPreview=root.GwentLayoutPicker.attach(layout,prefs.get('field-layout'));
    let layoutChosen=false;
    function syncLayout(){
      const shared=prefs.get('field-layout');
      if(!layoutChosen&&layout.value!==shared)layoutPreview.selectLayout(shared);
    }
    root.addEventListener('gwent-preferences',syncLayout);
    const connectPhone=root.GwentDesktop?.connectPhone;
    device.value=prefs.get('camera-device');
    $('setup-phone-help').textContent=connectPhone
      ?t('На компьютере останется счёт. В окне подключения создайте QR-код для камеры и откройте его на телефоне.','The score stays on the computer. Create a camera QR code in the pairing window and open it on your phone.')
      :t('Откройте этот сервер по HTTPS на телефоне, выберите «Камера» и откалибруйте мат. Счёт останется на этом экране.','Open this server over HTTPS on your phone, choose Camera and calibrate the board. The score stays on this screen.');

    function lock(locked){
      for(const control of [next,back,skip,referencePack,device])control.disabled=locked;
      wizard.setAttribute('aria-busy',String(locked));
    }
    async function checkReferences(){
      if(checkingReferences)return;
      checkingReferences=true;
      try{
        const response=await fetch('/api/health',{cache:'no-store'});
        if(!response.ok)return;
        const {references,referenceProfile}=await response.json();
        profilesAvailable=typeof referenceProfile==='string';
        if(!Number.isInteger(references))return;
        readiness.hidden=false;
        readiness.textContent=references>0
          ?t(`В индексе эталонов: ${references}. Если ваши карты выглядят иначе, импортируйте пакет для своей колоды.`,`References in the index: ${references}. If your cards look different, import a pack for your deck.`)
          :t('Эталонов пока нет. Импортируйте ZIP, чтобы камера могла распознавать карты.','No references are ready yet. Import a ZIP so the camera can recognize cards.');
      }catch{}finally{checkingReferences=false;}
    }
    function display(focus=false){
      const camera=usesCamera(),phone=device.value==='phone';
      panels.forEach((panel,index)=>{panel.hidden=index!==step;});
      $('first-setup-step').textContent=t(`Шаг ${step+1} из 3`,`Step ${step+1} of 3`);
      $('setup-board-choice').hidden=!camera;
      layoutPreview.element.hidden=!camera;
      $('setup-camera-next').hidden=!camera;
      $('setup-manual-next').hidden=camera;
      $('setup-current-help').hidden=phone;
      $('setup-phone-help').hidden=!phone;
      back.hidden=step===0;
      next.textContent=step<2?t('Далее','Next')
        :camera&&!phone?t('Открыть камеру','Open camera')
        :camera&&connectPhone?t('Подключить телефон','Connect a phone')
        :hasMatch()||hasLocalMatch()?t('Продолжить партию','Continue match'):t('Начать партию','Start match');
      skip.textContent=prefs.get('setup-complete')||hasMatch()?t('Закрыть мастер','Close wizard'):t('Пропустить настройку','Skip setup');
      if(focus)panels[step].querySelector('h3').focus();
    }
    function open(){
      if(!wizard.hidden)return;
      wizard.hidden=false;
      game.hidden=true;
      controls.hidden=true;
      display(true);
    }
    function close(){
      prefs.set('setup-complete',true);
      const url=new URL(location.href);
      url.searchParams.delete('setup');
      history.replaceState(null,'',url);
      wizard.hidden=true;
      layoutChosen=false;
      syncLayout();
      game.hidden=false;
      controls.hidden=false;
      onComplete();
      $('game-controls').querySelector('button').focus();
    }
    async function finish(skipSetup=false){
      lock(true);
      status.textContent=hasMatch()?'':t('Подключаю партию…','Opening the match…');
      try{
        if(!hasMatch())await startMatch();
        const camera=!skipSetup&&usesCamera();
        if(!skipSetup)prefs.set('play-mode',camera?'camera':'manual');
        if(camera){
          if(!layoutChosen){
            await prefs.ready;
            syncLayout();
          }
          const profile=root.GwentFieldLayouts.get(layout.value).referenceProfile;
          if(profilesAvailable&&!prefs.get('setup-complete')&&profile){
            await prefs.referenceProfile(profile);
          }
          if(layoutChosen&&layout.value!==prefs.get('field-layout'))prefs.set('field-layout',layout.value);
          prefs.set('camera-device',device.value);
          if(device.value==='phone'&&connectPhone)await connectPhone(document.documentElement.lang);
        }
        close();
        if(camera&&device.value==='current')location.assign('./camera.html');
      }catch(error){status.textContent=error.message;}
      finally{lock(false);}
    }
    next.onclick=()=>{
      if(step<2){
        step++;
        display(true);
        if(step===2&&usesCamera())void checkReferences();
        return;
      }
      return finish();
    };
    referencePack.onchange=async()=>{
      const file=referencePack.files[0];
      referencePack.value='';
      if(!file)return;
      lock(true);
      referenceStatus.textContent=t('Импортирую пакет эталонов…','Importing the reference pack…');
      try{
        const result=await packs.upload('reference-pack',file);
        referenceStatus.textContent=packs.referenceSummary(result.import);
        if(result.index?.state==='building')referenceStatus.textContent+=' '+t('Индекс распознавания обновляется. Пока можно настроить камеру.','The recognition index is updating. You can set up your camera now.');
        if(result.index?.state==='error')referenceStatus.textContent+=' '+t('Индекс не собрался. Повторите сборку на странице «Карты».','Index rebuild failed. Retry on the Cards page.');
        readiness.hidden=true;
      }catch(error){referenceStatus.textContent=error.message;}
      finally{lock(false);}
    };
    back.onclick=()=>{step--;display(true);};
    skip.onclick=()=>hasMatch()||prefs.get('setup-complete')?close():finish(true);
    for(const mode of modes)mode.onchange=()=>display();
    device.onchange=()=>display();
    layout.onchange=()=>{
      layoutChosen=true;
      prefs.set('field-layout',layout.value);
    };
    if(new URLSearchParams(location.search).get('setup')==='1')open();
    return {
      offer(){if(!prefs.get('setup-complete'))open();},
      refresh(){if(!wizard.hidden)display();}
    };
  }
  root.GwentSetup={attach};
})(globalThis);
