(() => {
  const $=id=>document.getElementById(id), G=GwentGeometry;
  const locale=globalThis.GwentLocale,t=locale?.text||((ru)=>ru),zoneLabel=locale?.zoneLabel||((zone)=>zone.label);
  const camera=$('camera-canvas'),mat=$('mat-canvas'),video=$('calibration-video'),ctx=camera.getContext('2d'),mctx=mat.getContext('2d');
  const layoutSelect=$('field-layout');
  const prefs=globalThis.GwentPreferences;
  const layoutId=prefs.get('field-layout');
  const layoutPicker=globalThis.GwentLayoutPicker.attach(layoutSelect,layoutId);
  const readVision=()=>({
    fps:Number(prefs.get('vision-fps')),
    align:prefs.get('vision-align'),
    threshold:prefs.get('vision-threshold'),
    resolution:Number(prefs.get('recognition-resolution')),
    autoZones:prefs.get('zones-auto')
  });
  let vision=readVision(),alertEnabled=prefs.get('tracking-sound');
  const layout=G.fieldLayout(layoutId);
  const previewSize=G.fieldSize(layout,680);
  mat.width=previewSize.width;
  mat.height=previewSize.height;
  const raw=document.createElement('canvas'),rctx=raw.getContext('2d',{willReadFrequently:true}),flat=document.createElement('canvas');flat.width=mat.width;flat.height=mat.height;
  // Keep the live preview inexpensive; build a sharper rectified frame only on a scan.
  const recognition=document.createElement('canvas'),scanRaw=document.createElement('canvas');recognition.width=960;recognition.height=1360;
  let recognitionKey='',recognitionMap,recognitionPixels;
  const previewWarp=globalThis.GwentCameraWarp?.create(mat.width,mat.height),scanWarp=globalThis.GwentCameraWarp?.create(960,1360);let previewBackend='CPU',captureBackend='CPU';
  let trackedCorners=null,trackingReference=null,trackingRequest=false,lastTrackingRequest=-Infinity,visionPose=null,poseSettlingUntil=0;
  const trackingCanvas=document.createElement('canvas');
  const activeCorners=()=>trackedCorners||corners;
  let orientationBusy=false,orientationConfirmed=false,orientationReviewed=false,orientationKey='';
  const orientationValid=()=>orientationConfirmed&&orientationKey===JSON.stringify(corners);
  let orientationNoticeTimer;
  function hideOrientationNotice(){clearTimeout(orientationNoticeTimer);$('orientation-notice').hidden=true;}
  function scheduleNoticeHide(){
    clearTimeout(orientationNoticeTimer);
    const notice=$('orientation-notice');
    if(notice.hidden||notice.dataset.tone==='error'||notice.contains?.(document.activeElement))return;
    orientationNoticeTimer=setTimeout(hideOrientationNotice,Math.max(7000,Math.min(20000,$('orientation-status').textContent.length*50)));
  }
  $('orientation-notice').onpointerenter=$('orientation-notice').onfocusin=()=>clearTimeout(orientationNoticeTimer);
  $('orientation-notice').onpointerleave=$('orientation-notice').onfocusout=scheduleNoticeHide;
  function orientationNotice(message,tone='info'){
    clearTimeout(orientationNoticeTimer);
    document.querySelectorAll('details[open]:has([data-close-details])').forEach(panel=>closeSetupPanel(panel,false));
    const notice=$('orientation-notice');notice.dataset.tone=tone;
    $('orientation-notice-title').textContent=tone==='error'?t('Проверьте настройку','Check your setup'):tone==='success'?t('Готово','Done'):t('Настройка камеры','Camera setup');
    $('orientation-status').textContent=message;notice.hidden=false;
    fitSetupPreviews();
    const rect=notice.getBoundingClientRect?.();
    if(rect&&(rect.top<0||rect.bottom>window.innerHeight))notice.scrollIntoView({block:'nearest'});
    // Errors stay readable until dismissed or resolved; successes need no action.
    scheduleNoticeHide();
  }
  function renderOrientation(){
    const button=$('orientation-confirm'),confirmed=orientationReviewed&&orientationValid();
    button.hidden=setupStep!=='zones';
    button.dataset.confirmed=String(confirmed);
    button.setAttribute('aria-pressed',String(confirmed));
    button.textContent=confirmed?t('Ориентация подтверждена','Orientation confirmed'):t('Ориентация верна','Orientation is correct');
  }
  $('orientation-dismiss').onclick=hideOrientationNotice;
  function closeSetupPanel(panel,restoreFocus=true){
    if(!panel)return;
    panel.open=false;
    if(restoreFocus)panel.querySelector('summary')?.focus();
  }
  document.querySelectorAll('[data-close-details]').forEach(button=>{
    button.onclick=()=>closeSetupPanel(button.closest('details'));
  });
  const optionalPanels='[data-setup-panel],.zone-precision,.setup-focus-instructions';
  document.querySelectorAll(optionalPanels).forEach(panel=>panel.addEventListener('toggle',()=>{
    if(panel.open){hideOrientationNotice();document.querySelectorAll(optionalPanels).forEach(other=>{if(other!==panel)closeSetupPanel(other,false);});}
  }));
  window.addEventListener('keydown',event=>{
    if(event.key!=='Escape')return;
    const panel=[...document.querySelectorAll('details[open]')].reverse().find(el=>el.querySelector('[data-close-details]'));
    if(panel){closeSetupPanel(panel);event.preventDefault();}
    else hideOrientationNotice();
  });

  const retail=layoutId==='retail-2025',autoOrientation=layout.markers||retail;
  const orientationHelp=layout.markers
    ? t('Белые полоски должны быть слева.','Keep the white strips on the left.')
    : retail
      ? t('Общая погода слева, верхний лидер справа.','Shared weather on the left, top leader on the right.')
      : t('Расположите ряды горизонтально.','Keep the rows horizontal.');
  async function orientSetup(){
    if(!autoOrientation||orientationBusy||capturing||!setupInProgress||baseline||!source()||!G.validCorners(corners))return false;
    orientationBusy=true;orientationConfirmed=false;orientationReviewed=false;const epoch=calibrationEpoch,snapshot=JSON.stringify(corners),step=setupStep;
    renderOrientation();orientationNotice(retail
      ? t('Проверяю ориентацию по рисунку английского поля…','Checking orientation against the English board layout…')
      : t('Ищу белые полоски…','Looking for the white strips…'));
    for(const id of ['orientation-auto','orientation-left','orientation-right','orientation-confirm','setup-next'])$(id).disabled=true;
    try{
      draw();const dimensions=raw.width+'x'+raw.height,c=document.createElement('canvas'),scale=Math.min(1,960/Math.max(raw.width,raw.height));c.width=Math.round(raw.width*scale);c.height=Math.round(raw.height*scale);c.getContext('2d').drawImage(raw,0,0,c.width,c.height);
      const image=await jpeg(c,.9),result=await window.GwentVision.post('/api/vision/calibrate',{image,corners:JSON.parse(snapshot),layout:layoutId},12000);
      if(epoch!==calibrationEpoch||snapshot!==JSON.stringify(corners)||step!==setupStep||dimensions!==raw.width+'x'+raw.height)return false;
      if(!result.reliable||!G.validCorners(result.corners))throw new Error(retail
        ? t('Границы рядов или боковой счётчик видны недостаточно чётко.','The row dividers or side score track are too hard to see.')
        : t('Не хватает видимых белых полосок для уверенного поворота.','Too few white Horn strips are visible to detect orientation.'));
      corners=result.corners;trackedCorners=null;shift={dx:0,dy:0};
      if(layout.markers){zones=G.markerZones(result.rowBounds);selectZones();}
      orientationConfirmed=true;orientationKey=JSON.stringify(corners);draw();
      renderOrientation();orientationNotice(retail
        ? t('Общая погода слева, верхний лидер справа.','Shared weather on the left, top leader on the right.')
        : t(`Найдено белых полосок: ${result.markers}.`,`White strips found: ${result.markers}.`),'success');
      return true;
    }catch(error){if(epoch===calibrationEpoch)orientationNotice(error.message+t(' Поверните ↶ / ↷ и подтвердите на шаге «Зоны».',' Rotate ↶ or ↷ and confirm on the Zones step.'),'error');return false;}
    finally{orientationBusy=false;for(const id of ['orientation-auto','orientation-left','orientation-right','orientation-confirm','setup-next'])$(id).disabled=false;}
  }
  function rotateSetup(turns){if(orientationBusy||capturing||!setupInProgress||baseline||!['corners','zones'].includes(setupStep))return;corners=G.rotateCorners(corners,turns);trackedCorners=null;shift={dx:0,dy:0};orientationConfirmed=false;orientationReviewed=false;zones=layout.zones();selectZones();draw();renderOrientation();orientationNotice(orientationHelp);}
  const unavailableOrientation=t('Для выбранного поля автоповорот пока недоступен. Он работает для русского мата с белыми полосками и официального английского поля. Используйте ↶ / ↷, проверьте ряды и нажмите «Ориентация верна».','Auto orientation is not available for this layout yet. It supports the Russian white-strip mat and the official English board. Use ↶ / ↷, check the rows and select Orientation is correct.');
  $('orientation-auto').hidden=false;
  if(!autoOrientation)$('orientation-auto').title=unavailableOrientation;
  $('orientation-auto').onclick=async()=>{
    if(!autoOrientation){orientationNotice(unavailableOrientation);return;}
    if(await orientSetup()){if(setupStep==='zones')refineZones();}
  };
  $('orientation-left').onclick=()=>rotateSetup(-1);$('orientation-right').onclick=()=>rotateSetup(1);
  $('orientation-confirm').onclick=()=>{if(setupStep!=='zones'||orientationBusy||!source()||!setupInProgress||baseline)return;orientationConfirmed=true;orientationReviewed=true;orientationKey=JSON.stringify(corners);renderOrientation();if(vision.autoZones)refineZones();orientationNotice(t('Ориентация подтверждена. Проверьте границы зон и продолжайте.','Orientation confirmed. Check the zone boundaries and continue.'),'success');};
  function jpeg(canvas,quality=.82){return new Promise((resolve,reject)=>canvas.toBlob(blob=>{if(!blob){reject(new Error(t('Кадр недоступен','Camera frame unavailable')));return;}const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);},'image/jpeg',quality));}
  async function requestTracking(now){
    if(trackingRequest||!trackingReference||setupInProgress||guard.locked||!vision.align||now-lastTrackingRequest<(shift.reliable?1800:1200))return;
    trackingRequest=true;lastTrackingRequest=now;const generation=referenceGeneration,epoch=calibrationEpoch,template=trackingReference;
    try{const scale=Math.min(1,960/Math.max(raw.width,raw.height));const w=Math.round(raw.width*scale),h=Math.round(raw.height*scale);if(trackingCanvas.width!==w)trackingCanvas.width=w;if(trackingCanvas.height!==h)trackingCanvas.height=h;trackingCanvas.getContext('2d').drawImage(raw,0,0,w,h);const image=await jpeg(trackingCanvas);if(epoch!==calibrationEpoch||generation!==referenceGeneration)return;const result=await window.GwentVision.post('/api/vision/track',{image,reference:template},12000);if(epoch!==calibrationEpoch||generation!==referenceGeneration||setupInProgress||guard.locked||!source())return;
      // Freshness refers to capture time, not the delayed server response time.
      visionPose={...result,time:now};
      if(result.reliable&&result.state==='found'&&G.validCorners(result.corners,true)){
        const correction=G.poseCorrection(activeCorners(),result.corners,shift.reliable&&shift.source!=='vision',guard.state==='ready');
        // Small corrections remain local; larger motion updates the complete
        // projective warp, keeping the baseline and card memory canonical.
        if(correction.apply){trackedCorners=result.corners;shift={dx:0,dy:0,angle:0,reliable:false};lastDetection=0;if(correction.reset){poseSettlingUntil=performance.now()+correction.settleMs;guard.goodSince=null;publishTracking('checking',t('Мат найден: автоматически совмещаю рисунок и зоны. Счёт сохранён.','Board found. Aligning the artwork with the zones. The score is saved.'));}}
      }
    }catch{/* Connection failure/blur is uncertainty, never proof of disappearance. */}finally{trackingRequest=false;}
  }
  function recognitionCanvas(){const longEdge=Math.round(vision.resolution*680/480),size=G.fieldSize(layout,longEdge),rendered=scanWarp?.render(source(),activeCorners(),size.width,size.height);if(rendered){captureBackend='WebGL';return rendered;}captureBackend='CPU';const sourceImage=source(),nativeW=sourceImage.videoWidth||sourceImage.naturalWidth,nativeH=sourceImage.videoHeight||sourceImage.naturalHeight,scale=Math.min(1,1920/Math.max(nativeW,nativeH));if(scanRaw.width!==Math.round(nativeW*scale))scanRaw.width=Math.round(nativeW*scale);if(scanRaw.height!==Math.round(nativeH*scale))scanRaw.height=Math.round(nativeH*scale);const scanContext=scanRaw.getContext('2d',{willReadFrequently:true});scanContext.drawImage(sourceImage,0,0,scanRaw.width,scanRaw.height);if(recognition.width!==size.width||recognition.height!==size.height){recognition.width=size.width;recognition.height=size.height;recognitionPixels=null;}const key=JSON.stringify([activeCorners(),scanRaw.width,scanRaw.height,longEdge]);if(key!==recognitionKey){recognitionKey=key;recognitionMap=new Uint32Array(recognition.width*recognition.height);const project=G.transform(activeCorners(),true);for(let y=0;y<recognition.height;y++)for(let x=0;x<recognition.width;x++){const p=project(x/(recognition.width-1),y/(recognition.height-1)),sx=Math.max(0,Math.min(scanRaw.width-1,Math.round(p.x*(scanRaw.width-1)))),sy=Math.max(0,Math.min(scanRaw.height-1,Math.round(p.y*(scanRaw.height-1))));recognitionMap[y*recognition.width+x]=p.x<0||p.x>1||p.y<0||p.y>1?scanRaw.width*scanRaw.height:sy*scanRaw.width+sx;}}const context=recognition.getContext('2d'),input=scanContext.getImageData(0,0,scanRaw.width,scanRaw.height),output=recognitionPixels??=context.createImageData(recognition.width,recognition.height),src=new Uint32Array(input.data.buffer),dst=new Uint32Array(output.data.buffer);for(let i=0;i<recognitionMap.length;i++)dst[i]=src[recognitionMap[i]];context.putImageData(output,0,0);return recognition;}
  let corners=[{x:.05,y:.05},{x:.95,y:.05},{x:.95,y:.95},{x:.05,y:.95}],zones=layout.zones(),stream=null,photo=null,frame=0,last=0,drag=-1,zoneDrag=null,baseline=null;
  const status=text=>$('calibration-status').textContent=text;
  const setupError=text=>{status(text);orientationNotice(text,'error');};
  const setupFeedback=text=>{status(text);orientationNotice(text);};
  const guard=new GwentOccupancy.TrackingGuard(),recovery=new GwentOccupancy.PoseRecovery(),section=document.querySelector('.calibration');
  let setupStep='camera',setupInProgress=true,needsCalibration=false,selectedCorner=0,audio=null,capturing=false,calibrationEpoch=0;
  const steps=['camera','corners','zones','baseline'];
  function publishTracking(state,reason){const previous=window.GwentTracking;window.GwentTracking={state,reason};if(previous?.state!==state||previous?.reason!==reason)window.dispatchEvent(new CustomEvent('gwent-tracking-status',{detail:window.GwentTracking}));}
  let alertGain=null;
  function alertStatus(message=''){
    const node=$('sound-status');node.hidden=!message;node.textContent=message;
  }
  function renderAlert(){
    const button=$('tracking-sound');
    button.setAttribute('aria-pressed',String(alertEnabled));
    button.textContent=alertEnabled?t('Сигнал мата включён','Board alert on'):t('Сигнал мата выключен','Board alert off');
    button.setAttribute('aria-label',button.textContent);button.title=button.textContent;
    if(alertGain)alertGain.gain.value=alertEnabled?1:0;
  }
  async function unlockAudio(){
    if(!alertEnabled||audio?.state==='running')return;
    try{
      const Audio=window.AudioContext||window.webkitAudioContext;
      audio??=new Audio();
      await audio.resume();
      if(!alertEnabled)return;
      if(audio.state!=='running')throw new Error();
      alertStatus();
    }catch{if(alertEnabled)alertStatus(t('Браузер блокирует сигнал. Переключите его после касания экрана.','The browser blocked the alert. Toggle it after tapping the screen.'));}
  }
  function alarm(){
    if(!alertEnabled)return;
    if(audio?.state!=='running'){
      alertStatus(t('Сигнал пока заблокирован браузером. Предупреждение показано на экране.','The browser blocked the sound. The warning is shown on screen.'));
      return;
    }
    if(!alertGain){alertGain=audio.createGain();alertGain.connect(audio.destination);}
    for(let i=0;i<3;i++){const oscillator=audio.createOscillator(),gain=audio.createGain(),at=audio.currentTime+i*.28;oscillator.frequency.value=i===1?880:660;gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(.18,at+.02);gain.gain.linearRampToValueAtTime(0,at+.18);oscillator.connect(gain);gain.connect(alertGain);oscillator.start(at);oscillator.stop(at+.2);}
  }
  function fitSetupPreviews(){
    if(typeof getComputedStyle!=='function')return;
    const focused=setupStep!=='ready'&&section.dataset.inline!=='true'&&['fixed','sticky'].includes(getComputedStyle(section).position);
    const actions=document.querySelector('.setup-actions'),fixedActions=actions&&getComputedStyle(actions).position==='fixed';
    if(focused&&actions)section.style.setProperty('--setup-footer-offset',Math.max(0,window.innerHeight-actions.getBoundingClientRect().top)+'px');
    const host=$(setupStep==='ready'?'recognition-notice-host':focused||fixedActions?'setup-notice-host':'calibration-notice-host');
    if($('orientation-notice').parentElement!==host)host.append($('orientation-notice'));
    for(const canvas of [camera,mat]){
      if(!focused){
        canvas.style.removeProperty('width');canvas.style.removeProperty('height');canvas.style.removeProperty('max-height');
        if(setupStep!=='ready'&&fixedActions){
          const rect=canvas.getBoundingClientRect();
          if(rect.height)canvas.style.maxHeight=Math.max(80,Math.floor(actions.getBoundingClientRect().top-rect.top-12))+'px';
        }
        continue;
      }
      canvas.style.removeProperty('max-height');
      const view=canvas.parentElement;if(!view||!view.clientHeight||!view.clientWidth)continue;
      const scale=Math.min((view.clientWidth-2)/canvas.width,(view.clientHeight-2)/canvas.height);
      canvas.style.width=Math.max(1,Math.floor(canvas.width*scale))+'px';canvas.style.height=Math.max(1,Math.floor(canvas.height*scale))+'px';
    }
  }
  if(typeof ResizeObserver==='function'){const setupResize=new ResizeObserver(fitSetupPreviews);setupResize.observe(camera.parentElement);setupResize.observe(mat.parentElement);setupResize.observe(document.querySelector('.setup-actions'));}
  function setStep(step){if(step!==setupStep)document.querySelectorAll('details[open]:has([data-close-details])').forEach(panel=>closeSetupPanel(panel,false));if(step!=='zones'&&zoneDrag){Object.assign(zoneDrag.zone,zoneDrag.original);zoneDrag=null;fields();}setupStep=step;section.dataset.setupStep=step;$(step==='ready'?'recognition-notice-host':'setup-notice-host').append($('orientation-notice'));fitSetupPreviews();renderOrientation();if(!['corners','zones'].includes(step))hideOrientationNotice();document.querySelectorAll('#setup-steps [data-step]').forEach(el=>{if(el.dataset.step===step)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});$('setup-back').disabled=step==='camera'||capturing;$('setup-next').textContent={camera:t('Далее: четыре угла','Next · Mark corners'),corners:t('Далее: проверить зоны','Next · Check zones'),zones:t('Сохранить зоны и продолжить','Save zones and continue'),baseline:t('Снять пустое поле и завершить','Capture empty board and finish'),ready:t('Готово','Done')}[step];$('setup-help').textContent={camera:t('Закрепите телефон: весь мат должен помещаться в кадре. Подключите камеру и нажмите «Далее».','Secure the phone so the whole board fits in the frame. Connect the camera and tap Next.'),corners:t('Отметьте четыре внешних угла по часовой стрелке. Стрелки сдвигают выбранный угол на один пиксель.','Mark the four outer corners clockwise. The arrows move the selected corner by one pixel.'),zones:t('Проверьте шесть рядов и боковые слоты. Если нужно, выберите зону и поправьте её границы. Затем сохраните зоны.','Check all six rows and the side slots. Select and adjust any zone that needs it, then save the zones.'),baseline:t('Уберите все карты и предметы с мата. Отметьте подтверждение и запустите снимок. Не двигайте телефон.','Remove all cards and objects. Check the confirmation box, start the capture and keep the phone still.'),ready:t('Мат автоматически сопровождается по рисунку. При смещении поиск временно приостанавливается и возобновляется после совмещения. Новая настройка нужна только при длительном исчезновении мата.','The app tracks the artwork. Recognition pauses during alignment and resumes automatically. Set up again if the board stays out of view for an extended time.')}[step];$('setup-focus-help').textContent=$('setup-help').textContent;document.querySelectorAll('[data-corner]').forEach(el=>el.setAttribute('aria-pressed',String(Number(el.dataset.corner)===selectedCorner)));}
  function beginSetup(step=null){if(capturing)return;$('zone-save-status').hidden=true;calibrationEpoch++;orientationConfirmed=false;orientationReviewed=false;setupInProgress=true;needsCalibration=true;baseline=null;reference=null;trackedCorners=null;trackingReference=null;visionPose=null;shift={dx:0,dy:0};selectedCorner=0;referenceGeneration++;occupancy.clear();$('tracking-alert').hidden=true;$('baseline-preview').hidden=true;$('empty-confirm').checked=false;publishTracking('setup',t('Настройка поля: распознавание приостановлено, счёт сохранён.','Board setup in progress. Recognition is paused and the score is saved.'));setStep(step||(source()?'corners':'camera'));save().catch(()=>{});draw();section.scrollIntoView({behavior:'smooth',block:'start'});}
  function lockField(){if(needsCalibration&&guard.locked&&window.GwentTracking?.state==='locked')return;guard.lock();needsCalibration=true;calibrationEpoch++;$('tracking-alert').hidden=false;publishTracking('locked',t('Поле потеряно. Пройдите настройку заново перед продолжением распознавания. Счёт сохранён.','Board lost. Run setup again to resume recognition. The score is saved.'));status(t('Мат практически отсутствует в кадре не менее 15 секунд. Нажмите «Настроить поле заново».','Most of the board has been out of view for at least 15 seconds. Tap Set up board again.'));alarm();save().catch(()=>{});$('tracking-alert').scrollIntoView({behavior:'smooth',block:'center'});}
  $('setup-start').onclick=()=>{unlockAudio();beginSetup();};
  $('setup-corners').onclick=()=>{unlockAudio();beginSetup(source()?'corners':'camera');status(source()?t('Установите четыре угла. Затем сохраните зоны и снимите новое пустое поле.','Mark the four corners, save the zones and capture a new empty-board reference.'):t('Подключите камеру: откроется настройка четырёх углов.','Connect the camera to adjust the four corners.'));};
  document.querySelectorAll('#setup-steps [data-step]').forEach(button=>button.onclick=()=>{if(capturing)return;const target=button.dataset.step;if(target==='camera'){beginSetup('camera');return;}if(target==='corners'){$('setup-corners').onclick();return;}if(setupStep!=='ready'&&steps.indexOf(target)<=steps.indexOf(setupStep)){setStep(target);draw();}else setupError(t('Сначала установите четыре угла и подтвердите зоны кнопкой «Далее».','Mark the four corners and confirm the zones with Next.'));});$('tracking-recalibrate').onclick=()=>{unlockAudio();beginSetup();};
  renderAlert();
  $('tracking-sound').onclick=()=>{
    alertEnabled=!alertEnabled;
    prefs.set('tracking-sound',alertEnabled);
    renderAlert();
    alertStatus();
    if(alertEnabled)void unlockAudio();
  };
  window.addEventListener('pointerdown',event=>{
    if(event.target!==$('tracking-sound'))void unlockAudio();
  },{once:true});
  $('setup-focus-toggle').onclick=()=>{
    const inline=section.dataset.inline!=='true';section.dataset.inline=String(inline);
    fitSetupPreviews();$('setup-focus-label').textContent=inline?t('Во весь экран','Full-screen setup'):t('Свернуть настройку','Minimize setup');
  };
  $('setup-back').onclick=()=>{if(capturing)return;setStep(steps[Math.max(0,steps.indexOf(setupStep)-1)]);draw();};
  $('setup-next').onclick=async()=>{unlockAudio();if(capturing||orientationBusy)return;if(!source()){setStep('camera');setupError(t('Сначала подключите камеру или откройте фото.','Connect the camera or open a photo first.'));return;}if(setupStep==='camera'){setStep('corners');draw();return;}if(setupStep==='corners'){if(!G.validCorners(corners)){setupError(t('Углы не должны пересекаться. Обведите их по часовой стрелке.','Mark the corners clockwise so the sides do not cross.'));return;}const epoch=calibrationEpoch;if(autoOrientation&&!orientationValid())await orientSetup();if(epoch!==calibrationEpoch||setupStep!=='corners')return;setStep('zones');if(!orientationValid())status(orientationHelp);else if(vision.autoZones)refineZones();draw();return;}if(setupStep==='zones'){if(await saveZones())setStep('baseline');return;}if(setupStep==='baseline')await captureBaseline();};
  document.querySelectorAll('[data-corner]').forEach(button=>button.onclick=()=>{selectedCorner=Number(button.dataset.corner);setStep(setupStep);draw();});
  document.querySelectorAll('[data-nudge]').forEach(button=>button.onclick=()=>{if(setupStep!=='corners')return;const [dx,dy]=button.dataset.nudge.split(',').map(Number),p=corners[selectedCorner];p.x=Math.max(0,Math.min(1,p.x+dx/Math.max(1,camera.width)));p.y=Math.max(0,Math.min(1,p.y+dy/Math.max(1,camera.height)));draw();});
  let reference=null,occupancy=new Map(),lastDetection=0,lastUi=0,measured=0,shift={dx:0,dy:0},referenceGeneration=0,referenceGeometry='',warpKey='',warpMap=null,settleUntil=0,lastAnalysis=-Infinity,previewPixels=null;
  async function prepareReference(){const generation=++referenceGeneration;reference=null;trackedCorners=null;visionPose=null;trackingReference=null;occupancy.clear();$('occupancy-events').replaceChildren();$('occupancy-zones').replaceChildren();lastDetection=0;shift={dx:0,dy:0};if(!baseline)return false;const geometry=JSON.stringify({corners,zones});try{const image=await createImageBitmap(baseline),c=document.createElement('canvas');c.width=image.width;c.height=image.height;const context=c.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0);image.close();if(generation!==referenceGeneration)return false;referenceGeometry=geometry;trackingReference=c.toDataURL('image/jpeg',.9);reference=GwentOccupancy.sample(context.getImageData(0,0,c.width,c.height));settleUntil=performance.now()+1500;return true;}catch{$('vision-status').textContent=t('Не удалось прочитать эталон. Снимите пустое поле заново.','Could not read the reference. Capture the empty board again.');return false;}}
  function detect(output){const now=performance.now();if(setupInProgress||!reference||now-lastAnalysis<200)return;lastAnalysis=now;if(needsCalibration||guard.locked){publishTracking('locked',t('Требуется повторная настройка поля. Счёт сохранён.','Run board setup again. The score is saved.'));return;}if(referenceGeometry!==JSON.stringify({corners,zones})){needsCalibration=true;publishTracking('setup',t('Геометрия изменена. Снимите новое пустое поле.','The zone geometry changed. Capture a new empty-board reference.'));$('vision-status').textContent=t('Геометрия изменена. Снимите пустое поле заново для включения обнаружения.','The zone geometry changed. Capture the empty board to re-enable detection.');return;}requestTracking(now);const current=GwentOccupancy.sample(output);if(now-lastDetection>350){shift=GwentOccupancy.align(reference,current,vision.align,shift,window.GwentTrackingMasks?.revision===referenceGeneration?window.GwentTrackingMasks.polygons:[]);lastDetection=now;}
    const quiet=recovery.observe(current,now),visible=G.playableVisible(activeCorners(),zones);
    if(now<settleUntil){$('vision-status').textContent=t('Стабилизация после снимка… Уберите руки от мата.','Waiting for a stable frame. Move your hands away from the board.');return;}
    const decision=recovery.decide(shift,visionPose,activeCorners(),visible,quiet,now);
    // A verified full homography is already in the warp. Never apply an
    // unreliable local residual on top of it, or compare removals at that offset.
    if(decision.reliable&&decision.source==='vision')shift={dx:0,dy:0,angle:0,offset:GwentOccupancy.lighting(reference,current,0,0),reliable:true,source:'vision'};
    const readings=GwentOccupancy.zones(reference,current,zones,shift,vision.threshold);
    const state=guard.update(decision.reliable&&now>=poseSettlingUntil,now,decision.absent);
    if(state==='locked'){lockField();return;}
    if(state!=='ready'){publishTracking(state,t('Проверяю положение мата: поиск карт временно приостановлен, калибровка и счёт сохранены.','Checking board position. Recognition is paused and setup and score are saved.'));occupancy.forEach(value=>{value.pending=null;value.since=now;});$('vision-status').textContent=!visible?t('Часть игровых зон вне кадра. Верните их в кадр — поиск продолжится автоматически.','Some playing zones are out of view. Bring them into view to resume recognition.'):decision.reliable?t('Мат совмещён. Подтверждаю устойчивость и возобновляю поиск…','Board aligned. Checking stability before resuming recognition…'):t('Уточняю положение по рисунку мата. Локальная проверка: ','Aligning the board from its artwork. Local check: ')+(shift.reliable?t('да','passed'):t('нет','pending'))+t('; подтверждение сервера: ',' · server confirmation: ')+(visionPose?.reliable?t('получено','received'):t('ожидается','pending'))+t('. Держите камеру неподвижно; новая настройка не требуется.','. Keep the camera still while alignment finishes.');return;}
    publishTracking('ready',t('Поле стабильно, распознавание разрешено.','Board stable. Recognition is available.'));
    const frameReference=reference,frameShift={...shift},frameThreshold=vision.threshold;
    window.dispatchEvent(new CustomEvent('gwent-camera-frame',{detail:{canvas:flat,recognitionCanvas,motionSample:GwentOccupancy.fingerprint(current,frameShift),emptyReference:trackingReference,zones:zones.map(z=>({...z})),shift:frameShift,revision:referenceGeneration,occupied:readings.map(r=>({...r,occupied:occupancy.get(r.id)?.occupied||false})),regionEmpty:polygon=>{const xs=polygon.map(p=>p[0]),ys=polygon.map(p=>p[1]),box={id:'card',x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};return GwentOccupancy.zones(frameReference,current,[box],frameShift,frameThreshold)[0]?.ratio<.035;},time:now}}));
    for(const reading of readings){const next=GwentOccupancy.transition(occupancy.get(reading.id),reading.ratio,now);occupancy.set(reading.id,next);if(next.event){const item=document.createElement('li');item.textContent=new Date().toLocaleTimeString(t('ru-RU','en'))+' · '+zoneLabel(reading)+' · '+(next.occupied?t('появилась карта / предмет','card or object added'):t('карта / предмет убраны','card or object removed'));$('occupancy-events').prepend(item);while($('occupancy-events').children.length>15)$('occupancy-events').lastChild.remove();}}
    if(now-lastUi>500){
      const fps=measured.toFixed(1),angle=(shift.angle||0).toFixed(2),occupiedCount=readings.filter(r=>occupancy.get(r.id)?.occupied).length;
      $('vision-status').textContent=t(
        `Обработка: ${fps} FPS · перспектива ${previewBackend}/${captureBackend} · сопровождение: сдвиг ${shift.dx}, ${shift.dy}, поворот ${angle}° · занято ${occupiedCount} зон.`,
        `Processing: ${fps} FPS · perspective ${previewBackend}/${captureBackend} · tracking: offset ${shift.dx}, ${shift.dy}, rotation ${angle}° · occupied zones: ${occupiedCount}.`
      );
      if($('occupancy-zones').closest('details')?.open)$('occupancy-zones').replaceChildren(...readings.map(r=>{
        const el=document.createElement('span'),occupied=occupancy.get(r.id)?.occupied;
        el.className=occupied?'occupied':'';
        el.textContent=zoneLabel(r)+': '+(occupied?t('занята','occupied'):t('пусто','empty'))+` (${Math.round(r.ratio*100)}%)`;
        return el;
      }));
      lastUi=now;
    }
  }
  const db=()=>new Promise((resolve,reject)=>{const req=indexedDB.open('gwent-calibration',1);req.onupgradeneeded=()=>req.result.createObjectStore('profiles');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  async function save(){
    const profile={version:4,corners:corners.map(p=>({...p})),zones:zones.map(z=>({...z})),baseline,needsCalibration,sourceWidth:raw.width,sourceHeight:raw.height,savedAt:new Date().toISOString()};
    // Some WebKit builds cannot persist Blobs in IndexedDB.
    if(profile.baseline)profile.baseline=await profile.baseline.arrayBuffer();
    const database=await db();
    try{
      await new Promise((resolve,reject)=>{
        const tx=database.transaction('profiles','readwrite');
        const store=tx.objectStore('profiles');
        // Preserve a completed snapshot when a draft or lost-board state replaces it.
        const complete=profile.baseline&&!profile.needsCalibration;
        const previous=store.get(layout.storageKey);
        previous.onsuccess=()=>{if(!complete&&previous.result?.baseline&&!previous.result.needsCalibration)store.put(previous.result,layout.storageKey+':last-good');};
        const request=store.put(profile,layout.storageKey);
        if(complete)store.put(profile,layout.storageKey+':last-good');
        tx.oncomplete=resolve;
        tx.onabort=tx.onerror=()=>reject(tx.error||request.error||new Error(t('Хранилище недоступно','Browser storage unavailable')));
      });
    }finally{database.close();}
  }
  let zoneDraftSave=Promise.resolve(),zoneEditRevision=0;
  function persistZoneDraft(){
    if(!setupInProgress||capturing||baseline)return Promise.resolve();
    const revision=++zoneEditRevision,epoch=calibrationEpoch,label=$('zone-save-status');label.hidden=false;label.textContent=t('Сохраняю на устройстве…','Saving on this device…');
    zoneDraftSave=zoneDraftSave.catch(()=>{}).then(()=>epoch===calibrationEpoch?save():null);
    zoneDraftSave.then(()=>{if(revision===zoneEditRevision&&epoch===calibrationEpoch)label.textContent=t('Сохранено на этом устройстве','Saved on this device');}).catch(()=>{if(revision===zoneEditRevision&&epoch===calibrationEpoch){label.textContent=t('Не удалось сохранить','Could not save');setupError(t('Не удалось сохранить изменения зон. Проверьте хранилище браузера и повторите настройку.','Could not save zone edits. Check browser storage and try again.'));}});
    return zoneDraftSave;
  }
  function selectZones(){const selected=$('zone-select').value;$('zone-select').replaceChildren(...zones.map(z=>{const o=document.createElement('option');o.value=z.id;o.textContent=zoneLabel(z);return o;}));if(zones.some(z=>z.id===selected))$('zone-select').value=selected;fields();}
  function fields(){const z=zones.find(z=>z.id===$('zone-select').value);$('zone-fields').replaceChildren();for(const [key,label] of [['x',t('Слева','Left')],['y',t('Сверху','Top')],['w',t('Ширина','Width')],['h',t('Высота','Height')]]){const wrap=document.createElement('label');wrap.textContent=label+' %';const input=document.createElement('input');input.type='number';input.inputMode='decimal';input.min=key==='w'||key==='h'?1:0;input.max=100;input.step=.1;input.value=(z[key]*100).toFixed(1);input.onchange=()=>{z[key]=Math.max(key==='w'||key==='h'?.01:0,Math.min(key==='x'||key==='y'?.99:1,Number(input.value)/100));z.w=Math.min(z.w,1-z.x);z.h=Math.min(z.h,1-z.y);fields();draw();void persistZoneDraft();};wrap.append(input);$('zone-fields').append(wrap);}}
  function source(){return stream&&video.readyState>=2?video:photo;}
  function draw(){renderOrientation();const src=source();if(!src)return;const w=src.videoWidth||src.naturalWidth,h=src.videoHeight||src.naturalHeight;if(!w||!h)return;if(raw.width!==Math.round(Math.min(960,w)))raw.width=Math.round(Math.min(960,w));if(raw.height!==Math.round(raw.width*h/w))raw.height=Math.round(raw.width*h/w);rctx.drawImage(src,0,0,raw.width,raw.height);if(setupStep!=='ready'){if(camera.width!==raw.width)camera.width=raw.width;if(camera.height!==raw.height)camera.height=raw.height;fitSetupPreviews();ctx.drawImage(raw,0,0);ctx.strokeStyle='#ffe09a';ctx.lineWidth=3;ctx.beginPath();corners.forEach((p,i)=>i?ctx.lineTo(p.x*camera.width,p.y*camera.height):ctx.moveTo(p.x*camera.width,p.y*camera.height));ctx.closePath();ctx.stroke();const markerScale=camera.width/Math.max(150,camera.getBoundingClientRect().width);corners.forEach((p,i)=>{ctx.beginPath();ctx.arc(p.x*camera.width,p.y*camera.height,20*markerScale,0,7);ctx.fillStyle=i===selectedCorner?'#476a30':'#8e2420';ctx.fill();ctx.fillStyle='white';ctx.font=`bold ${16*markerScale}px sans-serif`;ctx.fillText(i+1,p.x*camera.width-5*markerScale,p.y*camera.height+6*markerScale);});if(setupStep==='corners'){const zoom=$('corner-zoom'),zctx=zoom.getContext('2d'),p=corners[selectedCorner],span=100;zctx.fillStyle='#210f0c';zctx.fillRect(0,0,180,180);zctx.drawImage(raw,p.x*raw.width-span/2,p.y*raw.height-span/2,span,span,0,0,180,180);zctx.strokeStyle='#fff17a';zctx.lineWidth=2;zctx.beginPath();zctx.moveTo(90,0);zctx.lineTo(90,180);zctx.moveTo(0,90);zctx.lineTo(180,90);zctx.stroke();}}if(!G.validCorners(activeCorners(),true))return;
    const rendered=previewWarp?.render(src,activeCorners());if(rendered){previewBackend='WebGL';const context=flat.getContext('2d');context.drawImage(rendered,0,0);if(!setupInProgress&&reference&&performance.now()-lastAnalysis>=200)detect(context.getImageData(0,0,flat.width,flat.height));}else{previewBackend='CPU';
    const key=JSON.stringify([activeCorners(),raw.width,raw.height]);
    if(key!==warpKey){warpKey=key;warpMap=new Uint32Array(mat.width*mat.height);const project=G.transform(activeCorners(),true);for(let y=0;y<mat.height;y++)for(let x=0;x<mat.width;x++){const p=project(x/(mat.width-1),y/(mat.height-1)),sx=Math.max(0,Math.min(raw.width-1,Math.round(p.x*(raw.width-1)))),sy=Math.max(0,Math.min(raw.height-1,Math.round(p.y*(raw.height-1))));warpMap[y*mat.width+x]=p.x<0||p.x>1||p.y<0||p.y>1?raw.width*raw.height:sy*raw.width+sx;}}
    const input=rctx.getImageData(0,0,raw.width,raw.height),output=previewPixels??=mctx.createImageData(mat.width,mat.height),srcPixels=new Uint32Array(input.data.buffer),dstPixels=new Uint32Array(output.data.buffer);for(let i=0;i<warpMap.length;i++)dstPixels[i]=srcPixels[warpMap[i]];
    flat.getContext('2d').putImageData(output,0,0);detect(output);}
    paintZones();
  }
  function paintZones(){
    if(shift.dx||shift.dy||shift.angle){mctx.save();mctx.fillStyle='#210f0c';mctx.fillRect(0,0,mat.width,mat.height);mctx.translate(mat.width/2,mat.height/2);mctx.rotate(-(shift.angle||0)*Math.PI/180);mctx.translate(-mat.width/2-shift.dx*mat.width/96,-mat.height/2-shift.dy*mat.height/136);mctx.drawImage(flat,0,0);mctx.restore();}
    else mctx.drawImage(flat,0,0);
    const selected=zones.find(z=>z.id===$('zone-select').value),editing=setupStep==='zones';
    zones.forEach(core=>{const active=core===selected,z=editing&&active?core:G.detectionZone(core),occupied=occupancy.get(z.id)?.occupied;mctx.strokeStyle=active?'#fff':occupied?'#74ef99':'#efbf62';mctx.fillStyle=active?'#ffffff33':occupied?'#23b95044':'#b5372522';mctx.lineWidth=active?3:1;mctx.fillRect(z.x*mat.width,z.y*mat.height,z.w*mat.width,z.h*mat.height);mctx.strokeRect(z.x*mat.width,z.y*mat.height,z.w*mat.width,z.h*mat.height);if(active){mctx.fillStyle='#fff';mctx.font='12px sans-serif';mctx.fillText(zoneLabel(z),Math.min(z.x*mat.width,300),Math.max(14,z.y*mat.height));}});
    if(editing&&selected){
      const radius=5*mat.width/Math.max(150,mat.getBoundingClientRect().width);
      for(const x of [selected.x,selected.x+selected.w])for(const y of [selected.y,selected.y+selected.h]){
        mctx.beginPath();mctx.arc(x*mat.width,y*mat.height,radius,0,2*Math.PI);
        mctx.fillStyle='#fff';mctx.fill();mctx.strokeStyle='#673122';mctx.lineWidth=2;mctx.stroke();
      }
    }
  }
  const cardOverlay=document.createElement('canvas');cardOverlay.width=mat.width;cardOverlay.height=mat.height;let cachedOverlay=null;
  function paintCardOverlay(){const overlay=window.GwentRecognitionBoxes;if(!overlay||overlay.revision!==referenceGeneration||window.GwentTracking?.state!=='ready'||performance.now()-overlay.time>=4000)return;if(cachedOverlay!==overlay){cachedOverlay=overlay;const c=cardOverlay.getContext('2d');c.clearRect(0,0,mat.width,mat.height);c.font='11px sans-serif';for(const box of overlay.boxes){c.strokeStyle=box.held?'#a5ced1':box.confirmed?'#59eeff':'#ffa453';c.lineWidth=2;c.beginPath();box.polygon.forEach((p,i)=>i?c.lineTo(p[0]*mat.width,p[1]*mat.height):c.moveTo(p[0]*mat.width,p[1]*mat.height));c.closePath();c.stroke();const p=box.polygon[0];c.fillStyle='#101010';c.fillRect(p[0]*mat.width,p[1]*mat.height,Math.min(120,box.name.length*6),14);c.fillStyle='white';c.fillText(box.name.length>18?box.name.slice(0,17)+'…':box.name,p[0]*mat.width+2,p[1]*mat.height+11);}}mctx.drawImage(cardOverlay,0,0);}
  function loop(t){if(!stream)return;if(t-last>=1000/vision.fps-2){const elapsed=t-last;draw();paintCardOverlay();measured=measured?measured*.8+(1000/elapsed)*.2:1000/elapsed;last=t;}frame=requestAnimationFrame(loop);}
  let cameraRequest=0,cameraConnecting=false;
  function stop(){cameraRequest++;cameraConnecting=false;calibrationEpoch++;cancelAnimationFrame(frame);if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;guard.goodSince=null;guard.badSince=null;publishTracking(guard.locked?'locked':'paused',guard.locked?t('Требуется повторная настройка поля.','Run board setup again.'):t('Камера остановлена, счёт сохранён.','Camera stopped. The score is saved.'));}
  async function devices(request){const list=await navigator.mediaDevices.enumerateDevices();if(request!==cameraRequest)return;const selected=$('camera-device').value;$('camera-device').replaceChildren(new Option(t('Задняя камера / по умолчанию','Rear camera / default'),''),...list.filter(d=>d.kind==='videoinput').map((d,i)=>new Option(d.label||t(`Камера ${i+1}`,`Camera ${i+1}`),d.deviceId)));$('camera-device').value=selected;}
  async function connectCamera(){
    stop();const request=cameraRequest,id=$('camera-device').value;cameraConnecting=true;
    hideOrientationNotice();status(t('Подключаю выбранную камеру…','Connecting to the selected camera…'));
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error(t('Откройте приложение на localhost или HTTPS.','Open the app on localhost or over HTTPS.'));
      const nextStream=await navigator.mediaDevices.getUserMedia({video:{...(id?{deviceId:{exact:id}}:{facingMode:{ideal:'environment'}}),width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:30,max:30}},audio:false});
      if(request!==cameraRequest){nextStream.getTracks().forEach(track=>track.stop());return;}
      stream=nextStream;video.srcObject=stream;await video.play();
      if(request!==cameraRequest)return;
      await devices(request);if(request!==cameraRequest)return;
      // A different camera must establish its own alignment before scanning.
      visionPose=null;trackedCorners=null;shift={dx:0,dy:0};lastDetection=0;lastTrackingRequest=-Infinity;
      hideOrientationNotice();if(setupInProgress){beginSetup('camera');status(t(`Камера подключена: ${video.videoWidth}×${video.videoHeight}. Проверьте кадр и нажмите «Далее», чтобы установить углы.`,`Camera connected at ${video.videoWidth}×${video.videoHeight}. Check the frame and tap Next to mark the corners.`));}
      else{status(t('Камера подключена. Проверяю положение поля с сохранённой настройкой.','Camera connected. Checking board alignment against the saved setup.'));}
      frame=requestAnimationFrame(loop);
    }catch(error){if(request!==cameraRequest)return;stop();window.dispatchEvent(new CustomEvent('gwent-camera-error',{detail:{message:error.name==='NotAllowedError'?t('Разрешите доступ к камере в браузере и подключите её снова.','Allow camera access in the browser, then connect again.'):error.message}}));setupError(t('Камера недоступна: ','Camera unavailable: ')+(error.name==='NotAllowedError'?t('разрешите доступ в браузере.','allow camera access in the browser.'):error.message));}
    finally{if(request===cameraRequest)cameraConnecting=false;}
  }
  $('camera-start').onclick=connectCamera;
  $('camera-device').onchange=()=>{if(stream||cameraConnecting)return connectCamera();};
  $('camera-stop').onclick=()=>{stop();setupFeedback(t('Камера отключена. Зоны можно продолжить редактировать по последнему фото.','Camera disconnected. You can continue editing the zones using the last photo.'));};
  $('mat-photo').onchange=async event=>{const file=event.target.files[0];if(!file)return;stop();const url=URL.createObjectURL(file),image=new Image();try{image.src=url;await image.decode();photo=image;beginSetup();draw();setupFeedback(t('Фото загружено. Укажите углы и уточните зоны.','Photo loaded. Mark the corners and check the zones.'));}catch{setupError(t('Не удалось прочитать фотографию.','Could not open the photo.'));}finally{URL.revokeObjectURL(url);event.target.value='';}};
  function point(event,canvas){const r=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))};}
  camera.onpointerdown=e=>{if(setupStep!=='corners'||capturing)return;const p=point(e,camera),r=camera.getBoundingClientRect(),nearest=corners.reduce((best,q,i)=>Math.hypot((q.x-p.x)*r.width,(q.y-p.y)*r.height)<Math.hypot((corners[best].x-p.x)*r.width,(corners[best].y-p.y)*r.height)?i:best,0);drag=Math.hypot((corners[nearest].x-p.x)*r.width,(corners[nearest].y-p.y)*r.height)<28?nearest:selectedCorner;selectedCorner=drag;corners[drag]=p;setStep(setupStep);camera.setPointerCapture(e.pointerId);draw();};
  camera.onpointermove=e=>{if(drag<0)return;corners[drag]=point(e,camera);draw();};camera.onpointerup=()=>{if(drag<0)return;drag=-1;if(!G.validCorners(corners))setupError(t('Исправьте порядок углов: 1 → 2 → 3 → 4 по часовой стрелке.','Mark the corners in clockwise order: 1 → 2 → 3 → 4.'));else status(t('Угол установлен. Выберите следующий угол или нажмите «Далее».','Corner set. Select the next corner or tap Next.'));};camera.onpointercancel=()=>drag=-1;
  mat.onpointerdown=e=>{
    if(setupStep!=='zones'||capturing||zoneDrag||e.button!==0)return;
    const p=point(e,mat),rect=mat.getBoundingClientRect(),select=$('zone-select');
    const zone=zones.find(z=>z.id===select.value);
    const handle=G.zoneHandle(zone,p,rect.width,rect.height);
    if(!handle){
      const other=zones.find(z=>p.x>=z.x&&p.x<=z.x+z.w&&p.y>=z.y&&p.y<=z.y+z.h);
      if(other){select.value=other.id;fields();paintZones();}
      return;
    }
    zoneDrag={id:e.pointerId,zone,handle,start:p,original:{...zone}};
    mat.setPointerCapture(e.pointerId);
  };
  function moveZone(e){
    if(!zoneDrag||e.pointerId!==zoneDrag.id||setupStep!=='zones')return;
    const {zone,handle,start,original}=zoneDrag,p=point(e,mat);
    Object.assign(zone,G.dragZone(original,handle,p.x-start.x,p.y-start.y));
    paintZones();
  }
  mat.onpointermove=moveZone;
  mat.onpointerup=e=>{
    if(zoneDrag?.id!==e.pointerId)return;
    moveZone(e);zoneDrag=null;fields();void persistZoneDraft();
  };
  mat.onpointercancel=mat.onlostpointercapture=e=>{
    if(zoneDrag?.id!==e.pointerId)return;
    Object.assign(zoneDrag.zone,zoneDrag.original);zoneDrag=null;fields();paintZones();
  };
  $('zone-select').onchange=()=>{fields();draw();};
  let beforeRefine=null;
  function refineZones(feedback=false){if(!layout.markers)return;const report=feedback?setupFeedback:status,problem=feedback?setupError:status;if(!source()||!G.validCorners(corners)){problem(t('Подключите камеру или откройте фото, затем установите четыре угла.','Connect the camera or open a photo, then mark all four corners.'));return;}if(baseline){problem(t('Зоны зафиксированы снимком пустого поля. Для уточнения уберите карты, нажмите «Сохранить зоны», затем уточните границы и снимите новое пустое поле.','The empty-board snapshot locks the zones. To refine them, clear the board, choose Save zones, refine the boundaries and take a new snapshot.'));return;}draw();beforeRefine=zones.map(z=>({...z}));const result=GwentZoneRefinement.refine(flat.getContext('2d').getImageData(0,0,flat.width,flat.height),zones);zones=result.zones;selectZones();draw();report(t(`Уточнено границ по рисунку: ${result.found}. Границы общих рядов и столбцов согласованы. Проверьте зоны и снимите новый эталон. Жетоны учитываются только программой.`,`Refined ${result.found} boundaries from the artwork and aligned shared edges. Check the zones and capture a new empty-board reference. Track lives in the app.`));}
  $('zones-refine').onclick=()=>refineZones(true);
  $('zones-undo').onclick=()=>{if(!beforeRefine){setupFeedback(t('Пока нечего отменять.','There is no refinement to undo yet.'));return;}zones=beforeRefine;beforeRefine=null;selectZones();draw();setupFeedback(t('Предыдущие границы зон восстановлены.','Previous zone boundaries restored.'));};
  async function saveZones(){if(setupStep!=='zones'){setupError(t('Сначала пройдите шаги «Камера» и «Углы» мастера настройки.','Complete the Camera and Corners steps first.'));return false;}if(!orientationValid()||!orientationReviewed){const advice=t('Проверьте наложение зон и нажмите «Ориентация верна», затем сохраните зоны.','Check the zone overlay and press Orientation is correct before saving the zones.');status(advice);orientationNotice(advice,'error');return false;}if(!G.validCorners(corners)){setupError(t('Сначала исправьте четыре угла.','Correct the four corners first.'));return false;}try{await zoneDraftSave.catch(()=>{});needsCalibration=true;baseline=null;await showBaseline();publishTracking('setup',t('Снимите пустое поле перед продолжением поиска.','Capture the empty board to resume recognition.'));$('vision-status').textContent=t('Снимите пустое поле для обнаружения карт.','Capture the empty board to detect cards.');await save();status(t('Углы и зоны сохранены. Перейдите к снимку пустого поля.','Corners and zones saved. Continue to the empty-board capture.'));return true;}catch{setupError(t('Не удалось сохранить калибровку. Проверьте доступное хранилище браузера.','Could not save setup. Check the browser’s available storage.'));return false;}};
  async function captureBaseline(){if(capturing)return false;if(setupStep!=='baseline'||!$('empty-confirm').checked){setupError(t('Перейдите к шагу «Пустое поле» и подтвердите, что карты убраны.','Go to the Empty board step and confirm that you removed the cards.'));return false;}if(!source()||!G.validCorners(corners)){setupError(t('Нужен кадр камеры или фото и корректные четыре угла.','Connect a camera or open a photo and mark four valid corners.'));return false;}hideOrientationNotice();capturing=true;const epoch=calibrationEpoch;$('setup-next').disabled=true;$('setup-back').disabled=true;try{for(let second=3;second>0;second--){$('setup-focus-progress').hidden=false;$('setup-countdown-value').textContent=String(second);status(t(`Снимок через ${second}… Уберите руки и не двигайте телефон.`,`Capturing in ${second}… Move your hands away and keep the phone still.`));await new Promise(resolve=>setTimeout(resolve,1000));if(epoch!==calibrationEpoch||!source())throw new Error('cancelled');}draw();const blob=await new Promise(resolve=>flat.toBlob(resolve,'image/png'));if(!blob||epoch!==calibrationEpoch)throw new Error('cancelled');baseline=blob;if(!await showBaseline())throw new Error('reference');needsCalibration=false;await save();setupInProgress=false;guard.arm();publishTracking('checking',t('Проверяю устойчивость поля после настройки…','Checking that the board is stable…'));$('tracking-alert').hidden=true;setStep('ready');status(t('Настройка завершена. Проверяю сопровождение; затем можно вернуть карты на прежние места.','Setup complete. Once tracking is stable, return the cards to their previous positions.'));return true;}catch(error){needsCalibration=true;setupInProgress=true;publishTracking('setup',t('Настройка не завершена. Повторите снимок пустого поля.','Setup is incomplete. Capture the empty board again.'));status(error?.message==='cancelled'?t('Снимок отменён: камера остановлена или настройка изменена.','Capture cancelled because the camera stopped or the setup changed.'):t('Не удалось сохранить пустое поле. Повторите снимок.','Could not save the empty-board reference. Try again.'));orientationNotice($('calibration-status').textContent,'error');return false;}finally{capturing=false;$('setup-focus-progress').hidden=true;$('setup-next').disabled=false;$('setup-back').disabled=false;}};
  let baselineUrl;function showBaseline(){const prepared=prepareReference();if(baselineUrl)URL.revokeObjectURL(baselineUrl);if(!baseline){$('baseline-preview').hidden=true;return prepared;}baselineUrl=URL.createObjectURL(baseline);$('baseline-preview').src=baselineUrl;$('baseline-preview').hidden=false;return prepared;}
  async function load(quiet=false){
    if(!quiet)await zoneDraftSave.catch(()=>{});
    if(capturing||orientationBusy)return;
    if(quiet&&guard.locked)return;
    const epoch=++calibrationEpoch,button=$('calibration-load');button.disabled=true;
    try{
      const database=await db();let profile;
      try{
        profile=await new Promise((resolve,reject)=>{
          const store=database.transaction('profiles').objectStore('profiles');
          const active=store.get(layout.storageKey),last=store.get(layout.storageKey+':last-good');
          const done=()=>{if(active.readyState!=='done'||last.readyState!=='done')return;resolve(quiet?active.result:(last.result||active.result));};
          active.onsuccess=last.onsuccess=done;active.onerror=last.onerror=()=>reject(active.error||last.error);
        });
      }finally{database.close();}
      if(epoch!==calibrationEpoch)return;
      if(!profile||(!quiet&&(!profile.baseline||profile.needsCalibration))){
        if(!quiet)orientationNotice(t('Для этого поля пока нет завершённой настройки. Пройдите четыре шага и снимите пустой мат.','No completed setup for this layout yet. Complete the four steps and capture the empty board.'),'error');
        return;
      }
      if(!G.validCorners(profile.corners))throw new Error();
      corners=profile.corners;const savedZones=profile.zones.filter(G.cameraZone);
      const repaired=layout.markers&&profile.version!==4?G.repairRows(savedZones):{zones:savedZones,changed:false};
      zones=repaired.zones;
      baseline=repaired.changed?null:profile.baseline instanceof ArrayBuffer?new Blob([profile.baseline],{type:'image/png'}):profile.baseline;
      needsCalibration=!!profile.needsCalibration||repaired.changed||!baseline;setupInProgress=needsCalibration;selectZones();
      if(needsCalibration){
        reference=null;if(profile.needsCalibration){guard.lock();$('tracking-alert').hidden=false;}
        publishTracking('setup',t('Нужна настройка поля и новый снимок пустого мата.','Set up the board and take a new empty-board snapshot.'));
        setStep('camera');status(t('Настройка не завершена. Загрузите последнюю готовую настройку или пройдите шаги заново.','Setup is incomplete. Load the last completed setup or run the steps again.'));
      }else if(await showBaseline()){
        if(epoch!==calibrationEpoch)return;
        guard.arm();setupInProgress=false;$('tracking-alert').hidden=true;lastTrackingRequest=-Infinity;poseSettlingUntil=0;
        orientationConfirmed=true;orientationKey=JSON.stringify(corners);setStep('ready');
        publishTracking(stream?'checking':'paused',t('Проверяем положение мата перед распознаванием.','Checking board position before recognition.'));
        status('');$('vision-status').textContent='';if(!quiet)await save();
      }else{
        needsCalibration=true;setupInProgress=true;publishTracking('setup',t('Не удалось прочитать пустое поле. Повторите настройку.','Could not read the empty-board reference. Run setup again.'));
        setStep('camera');setupError(t('Не удалось прочитать пустое поле. Повторите настройку.','Could not read the empty-board reference. Run setup again.'));
      }
      draw();
    }catch{
      const message=t('Не удалось загрузить настройку. Проверьте хранилище браузера или настройте поле заново.','Could not load setup. Check browser storage or set up the board again.');
      status(message);if(!quiet)orientationNotice(message,'error');
    }finally{button.disabled=false;}
  }
  if(!layout.markers){
    $('zones-refine').hidden=true;
    $('zones-undo').hidden=true;
    $('orientation-status').textContent=orientationHelp;
  }
  layoutSelect.onchange=async()=>{
    if(capturing||orientationBusy){layoutPicker.selectLayout(layoutId);return;}
    try{await zoneDraftSave;if(!prefs.set('field-layout',layoutSelect.value))throw new Error();await prefs.flush?.();location.reload();}
    catch{layoutPicker.selectLayout(layoutId);setupError(t('Не удалось сохранить выбор профиля поля.','Could not save the selected board layout.'));}
  };
  window.addEventListener('gwent-preferences',()=>{
    if(layoutId!==prefs.get('field-layout')){if(!capturing&&!orientationBusy)void zoneDraftSave.catch(()=>{}).then(()=>location.reload());return;}
    vision=readVision();alertEnabled=prefs.get('tracking-sound');renderAlert();
  });
  $('calibration-load').onclick=()=>load();window.addEventListener('pagehide',stop);window.addEventListener('pageshow',event=>{if(!event.persisted)return;if(layoutId!==prefs.get('field-layout')){location.reload();return;}vision=readVision();alertEnabled=prefs.get('tracking-sound');renderAlert();});selectZones();setStep('camera');publishTracking('setup',t('Подключите камеру и завершите настройку поля.','Connect the camera and finish board setup.'));load(true);
})();
