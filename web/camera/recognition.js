(function(root){
  const locale=root.GwentLocale,t=locale?.text||((ru)=>ru),zoneLabel=locale?.zoneLabel||((zone)=>zone.label);
  const cardName=locale?.cardName||((card)=>card.name),factionName=locale?.faction||((name)=>name);
  function polygonArea(points){return Math.abs(points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p[0]*q[1]-q[0]*p[1];},0))/2;}
  function overlap(polygon,zone){let points=polygon.map(p=>[...p]);for(const [axis,bound,sign] of [[0,zone.x,1],[0,zone.x+zone.w,-1],[1,zone.y,1],[1,zone.y+zone.h,-1]]){const out=[];for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],insideA=(a[axis]-bound)*sign>=0,insideB=(b[axis]-bound)*sign>=0;if(insideA)out.push(a);if(insideA!==insideB){const t=(bound-a[axis])/(b[axis]-a[axis]);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}}points=out;if(!points.length)return 0;}return polygonArea(points);}
  function usable(card,zone){if(zone.id.endsWith('-deck')||zone.id.endsWith('-discard'))return false;if(zone.id.endsWith('-leader'))return card.type==='leader'||card.type==='leader-back';if(zone.id.endsWith('-weather'))return card.type==='weather'||card.type==='special';if(zone.id.endsWith('-horn'))return card.type==='special'&&(card.abilities||[]).some(a=>a==='horn'||a==='mardroeme');const row=zone.id.split('-')[1];return card.type==='unit'&&(card.row===row||card.agile&&['melee','ranged'].includes(row))||card.type==='special'&&/чучело|казнь/i.test(card.name);}
  function assignZone(polygon,zones,card=null){
    const area=polygonArea(polygon);if(!area)return null;
    const ranked=zones.filter(z=>!/(?:gems|deck|discard)$/.test(z.id)&&(!card||usable(card,z))).map(z=>({zone:z,area:overlap(polygon,z)})).sort((a,b)=>b.area-a.area);
    const first=ranked[0];if(!first)return null;if(first.area/area>=.55)return first.zone;
    const z=first.zone,padded={x:z.x-.005,y:z.y-.004,w:z.w+.01,h:z.h+.008};
    if(first.area/area>=.4&&overlap(polygon,padded)/area>=.6&&(first.area-(ranked[1]?.area||0))/area>=.12)return z;
    if(card?.type==='unit'&&/^(top|bottom)-(melee|ranged|siege)$/.test(z.id)){
      const xs=polygon.map(p=>p[0]),ys=polygon.map(p=>p[1]),dx=(Math.max(...xs)-Math.min(...xs))*.55,dy=(Math.max(...ys)-Math.min(...ys))*.35;
      const allowance={x:z.x-dx,y:z.y-dy,w:z.w+dx*2,h:z.h+dy*2};
      if(first.area/area>=.25&&overlap(polygon,allowance)/area>=.65&&(first.area-(ranked[1]?.area||0))/area>=.18)return z;
    }
    return null;
  }
  function remember(previous,signature){const history=[...(previous?.history||[]),signature].slice(-5);return {history,count:history.filter(s=>s===signature).length,signature,applied:previous?.applied??null};}
  function samePlace(a,b){const center=p=>p.reduce((s,q)=>[s[0]+q[0]/p.length,s[1]+q[1]/p.length],[0,0]),x=center(a),y=center(b);return Math.hypot(x[0]-y[0],x[1]-y[1])<Math.sqrt(Math.max(polygonArea(a),polygonArea(b)))*.65;}
  function controlEmpty(zoneId,reading){return /-(?:horn|weather)$/.test(zoneId)&&Number.isFinite(reading?.ratio)&&reading.ratio<.035;}
  function polygonDistance(a,b){const center=p=>p.reduce((s,q)=>[s[0]+q[0]/p.length,s[1]+q[1]/p.length],[0,0]);const x=center(a),y=center(b);return Math.hypot(x[0]-y[0],x[1]-y[1]);}
  function steadyPolygon(previous,next){
    let best=next,cost=Infinity;for(let k=0;k<4;k++){const candidate=next.map((_,i)=>next[(i+k)%4]),value=candidate.reduce((s,p,i)=>s+(p[0]-previous[i][0])**2+(p[1]-previous[i][1])**2,0);if(value<cost){cost=value;best=candidate;}}
    if(cost<1e-16)return previous.map(p=>[...p]);
    const area=polygonArea(previous),ratio=polygonArea(next)/Math.max(1e-8,area);
    if(ratio<.7||ratio>1.4||Math.sqrt(cost/4)>Math.sqrt(area)*.16)return best;
    return best.map((p,i)=>p.map((v,j)=>previous[i][j]*.7+v*.3));
  }
  function sameFootprint(a,b){
    const area=polygonArea(a),ratio=polygonArea(b)/Math.max(1e-8,area);
    if(ratio<.9||ratio>1.1)return false;
    let error=Infinity;
    for(let k=0;k<4;k++)error=Math.min(error,b.reduce((s,p,i)=>s+(p[0]-a[(i+k)%4][0])**2+(p[1]-a[(i+k)%4][1])**2,0));
    return Math.sqrt(error/4)<Math.sqrt(area)*.04;
  }
  const isDecoy=card=>card?.type==='special'&&(/чучело/i.test(card.name||'')||(card.abilities||[]).includes('decoy'));
  class ScanSchedule{
    constructor(){this.reset();}
    reset(){this.last=-Infinity;this.baseline=null;this.burstUntil=-Infinity;this.mode=t('быстрый поиск','fast scan');}
    changed(sample){if(!this.baseline||sample.length!==this.baseline.length)return true;let offset=0;for(let i=0;i<sample.length;i++)offset+=sample[i]-this.baseline[i];offset=Math.max(-25,Math.min(25,offset/sample.length));let changed=0;for(let i=0;i<sample.length;i++)if(Math.abs(sample[i]-this.baseline[i]-offset)>12)changed++;return changed>Math.max(8,sample.length*.003);}
    due(now,sample,fallback=450){if(!sample)return now-this.last>=fallback;if(this.changed(sample))this.burstUntil=now+2400;const active=now<this.burstUntil;this.mode=active?t('быстрый поиск','fast scan'):t('поле неподвижно · экономный режим','board still · reduced scan rate');return now-this.last>=(active?600:2500);}
    record(now,sample){if(!this.baseline)this.burstUntil=now+2400;this.last=now;this.baseline=sample?Uint8Array.from(sample):null;}
  }
  class CardMemory {
    constructor(){this.zones=new Map();this.tick=0;}
    clear(){this.zones.clear();this.tick=0;}
    update(zoneId,matches,regionEmpty,slotEmpty=false){
      const empty=slotEmpty&&/-(?:horn|weather)$/.test(zoneId);if(empty)matches=[];
      const tracks=this.zones.get(zoneId)||[];const used=new Set();const tick=++this.tick;
      // Match identities across the entire row before considering a different
      // identity at the old position. Distance alone must not create a copy.
      const assigned=new Map();
      const pair=(predicate)=>{const candidates=[];for(const match of matches)if(!assigned.has(match))for(const track of tracks)if(!used.has(track)&&predicate(track,match))candidates.push({match,track,distance:polygonDistance(track.polygon,match.polygon)});candidates.sort((a,b)=>a.distance-b.distance);for(const {match,track} of candidates)if(!assigned.has(match)&&!used.has(track)){assigned.set(match,track);used.add(track);}};
      pair((t,m)=>t.cardId===m.cardId&&samePlace(t.polygon,m.polygon));
      pair((t,m)=>t.cardId===m.cardId);
      // A nearby new card may cover a confirmed card; proximity alone must
      // not replace that card's identity. Reserve identity correction for an
      // essentially unchanged footprint, or for not-yet-confirmed tracks.
      pair((t,m)=>samePlace(t.polygon,m.polygon)&&(!t.confirmed||sameFootprint(t.polygon,m.polygon))&&!(t.confirmed&&t.card?.type==='unit'&&isDecoy(m.card)));
      for(const match of matches){
        let track=assigned.get(match);
        if(!track){track={...match,confirmed:false,history:[],emptyCount:0};tracks.push(track);}
        used.add(track);track.emptyCount=0;track.seen=tick;
        if(track.confirmed&&track.cardId===match.cardId)track.held=false;
        track.history=[...track.history,match.cardId].slice(-5);
        const count=track.history.filter(id=>id===match.cardId).length,required=match.method==='template'?3:match.inliers>=12&&match.confidence>=.79?2:match.inliers<7?4:3;
        if(count>=required){const polygon=track.confirmed&&track.cardId===match.cardId?steadyPolygon(track.polygon,match.polygon):match.polygon;Object.assign(track,match,{polygon,confirmed:true,held:false});}
        else if(!track.confirmed)Object.assign(track,match,{held:false});
      }
      for(const track of tracks){if(!used.has(track)){track.history=[...track.history,null].slice(-5);track.held=true;track.emptyCount=empty||regionEmpty?.(track.polygon)===true?track.emptyCount+1:0;}}
      const kept=tracks.filter(t=>t.emptyCount<3);this.zones.set(zoneId,kept);return kept.map(t=>({...t}));
    }
  }
  const api={assignZone,overlap,remember,CardMemory,controlEmpty,ScanSchedule,steadyPolygon};root.GwentRecognition=api;if(typeof module!=='undefined')module.exports=api;
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id);
  let game;
  async function ensureGame(){
    if(typeof root.GwentGame?.applyCamera!=='function'){
      await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='./'+(root.location?.pathname?.endsWith('/camera.html')?'camera-game.js':'app.js')+'?retry='+Date.now();script.onload=resolve;script.onerror=()=>reject(new Error(t('Не удалось загрузить модуль игры. Обновите страницу','Could not load the game module. Reload the page.')));document.head.append(script);});
    }
    game=root.GwentGame;
    if(typeof game?.applyCamera!=='function'||typeof game?.registry!=='function')throw new Error(t('Модуль игры не запустился. Обновите страницу; калибровку удалять не нужно','The game module could not start. Reload the page. Your board setup is saved.'));
  }
  let latest=null,busy=false,lastScan=0,session=0,lastUsable=0,failures=0,retryAt=0;const stable=new Map(),manualZones=new Set(),accepted=new Map(),memory=new CardMemory(),clearedControls=new Set(),schedule=new ScanSchedule();
  function message(text,brief=text){$('recognition-status').textContent=text;const feedback=$('recognition-feedback');if(feedback)feedback.textContent=brief;}
  function scanStats(found,counted,elapsed){for(const [id,value] of [['recognition-found',found],['recognition-counted',counted],['recognition-latency',elapsed]]){const el=$(id);if(el)el.textContent=value;}}
  let recognitionIssue=null;
  function showRecognitionIssue(title,text,key){const panel=$('recognition-issue');if(!panel)return;recognitionIssue=key;$('recognition-issue-title').textContent=title;$('recognition-issue-text').textContent=text;panel.hidden=false;}
  function clearRecognitionIssue(key){if(recognitionIssue!==key)return;const panel=$('recognition-issue');if(panel)panel.hidden=true;recognitionIssue=null;}
  function trackingAdvice(info){
    if(info.state==='ready'){clearRecognitionIssue('tracking');return;}
    if(info.state==='setup'){clearRecognitionIssue('tracking');return;}
    const text=info.state==='locked'?t('Поле потеряно. Загрузите последнюю настройку, если камера и мат не менялись, или настройте поле заново. Счёт сохранён.','Board lost. Load the last setup if the camera and board are unchanged, or set up again. The score is saved.')
      :info.state==='paused'?t('Подключите камеру, чтобы продолжить распознавание. Счёт и настройка сохранены.','Connect the camera to resume recognition. Your score and setup are saved.')
      :t('Верните весь мат в кадр, уберите руки и держите камеру неподвижно. Распознавание продолжится после совмещения.','Bring the whole board into view, move your hands away and keep the camera still. Recognition resumes after alignment.');
    showRecognitionIssue(info.state==='paused'?t('Камера остановлена','Camera stopped'):t('Проверяем положение поля','Checking board alignment'),text,'tracking');
  }
  root.addEventListener('gwent-camera-error',event=>showRecognitionIssue(t('Камера недоступна','Camera unavailable'),event.detail.message,'tracking'));
  function reportError(stage,error){const detail={stage,name:error.name||'Error',message:error.message,stack:error.stack||''};(root.GwentVision??={}).lastError=detail;const output=$('vision-error-detail'),panel=$('vision-errors');if(output&&panel){output.textContent=new Date().toLocaleTimeString('ru-RU')+' · '+JSON.stringify(detail,null,2);panel.hidden=false;}}
  let trackingBlocked=!!root.GwentTracking&&root.GwentTracking.state!=='ready',resumeAfterTracking=false;
  function trackingStatus(info){trackingAdvice(info);const blocked=info.state!=='ready';if(blocked){resumeAfterTracking||=$('recognition-auto').checked;$('recognition-auto').checked=false;session++;latest=null;root.GwentRecognitionBoxes=null;message(info.reason||t('Сначала настройте поле. Счёт сохранён.','Set up the board first. The score is saved.'));}else if(resumeAfterTracking){$('recognition-auto').checked=true;resumeAfterTracking=false;message(t('Сопровождение восстановлено, автоматическое распознавание продолжено.','Tracking recovered. Automatic recognition has resumed.'));}trackingBlocked=blocked;if(blocked)schedule.reset();$('recognition-auto').disabled=blocked;$('recognition-once').disabled=blocked;}
  root.addEventListener('gwent-tracking-status',event=>trackingStatus(event.detail));if(root.GwentTracking)trackingStatus(root.GwentTracking);
  const scanInterval=/\.home$|^localhost$|^192\.168\./.test(root.location?.hostname||'')?450:1800;
  root.addEventListener('gwent-camera-frame',event=>{latest=event.detail;lastUsable=performance.now();if($('recognition-auto').checked&&!busy&&schedule.due(performance.now(),latest.motionSample,scanInterval)&&performance.now()>=retryAt)scan();});
  let captureCanvas;
  async function capture(frame){const source=frame.recognitionCanvas?.()||frame.canvas,canvas=captureCanvas??=document.createElement('canvas');if(canvas.width!==source.width)canvas.width=source.width;if(canvas.height!==source.height)canvas.height=source.height;const context=canvas.getContext('2d'),s=frame.shift;context.save?.();context.fillStyle='#210f0c';context.fillRect(0,0,canvas.width,canvas.height);context.translate(canvas.width/2,canvas.height/2);context.rotate(-(s.angle||0)*Math.PI/180);context.translate(-canvas.width/2-s.dx*canvas.width/96,-canvas.height/2-s.dy*canvas.height/136);context.drawImage(source,0,0);context.restore?.();if(!canvas.toBlob||!root.FileReader)return canvas.toDataURL('image/jpeg',.94);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94));if(!blob)throw new Error(t('Не удалось подготовить кадр камеры','Could not prepare the camera frame.'));return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}

  async function setManual(zone,entries,text){try{await game.applyCamera(zone.id,entries);manualZones.add(zone.id);message(text);}catch(error){reportError('score',error);message(t('Не удалось сохранить корректировку на сервере: ','Could not save the correction on the server: ')+error.message);}}
  const resultPanels=new Map();let panelRegistry,artworkAfter=0;
  const abilityLabels={
    spy:t('Шпион','Spy'),medic:t('Медик','Medic'),bond:t('Прочная связь','Tight Bond'),
    morale:t('Боевой дух','Morale Boost'),horn:t('Рог','Horn'),muster:t('Сбор','Muster'),
    scorch:t('Казнь','Scorch'),berserker:t('Берсерк','Berserker'),mardroeme:t('Мардрём','Mardroeme')
  };
  const weatherLabels={frost:t('Мороз','Biting Frost'),fog:t('Мгла','Impenetrable Fog'),
    rain:t('Ливень','Torrential Rain'),clear:t('Ясное небо','Clear Weather')};
  const types={unit:t('Отряд','Unit'),special:t('Особая','Special'),weather:t('Погода','Weather'),leader:t('Лидер','Leader')};
  const rows=Object.fromEntries(['melee','ranged','siege'].map(row=>[row,locale?.row(row)||row]));
  function abilitiesOf(card){return [...new Set([...(card.abilities||[]),card.ability].filter(key=>Object.hasOwn(abilityLabels,key)))];}
  function field(form,title,control){const label=document.createElement('label');label.append(title,control);form.append(label);return control;}
  function selectField(form,title,options,value){
    const select=document.createElement('select');
    for(const [key,name] of Object.entries(options))select.append(new Option(name,key));
    select.value=value;return field(form,title,select);
  }
  function optionsField(form,title,options,values){
    const group=document.createElement('fieldset'),legend=document.createElement('legend');
    legend.textContent=title;group.append(legend);form.append(group);
    return Object.entries(options).map(([key,name])=>{
      const input=document.createElement('input');input.type='checkbox';input.value=key;input.checked=values.includes(key);
      field(group,name,input);return input;
    });
  }
  function readPhoto(file){
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file),img=new Image();
      img.onload=()=>{
        try{
          const scale=Math.min(1,1100/Math.max(img.naturalWidth,img.naturalHeight));
          const canvas=document.createElement('canvas');
          canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);
          canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
          resolve(canvas.toDataURL('image/jpeg',.94));
        }catch(error){reject(error);}finally{URL.revokeObjectURL(url);}
      };
      img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error(t('Не удалось открыть фото.','Could not open the photo.')));};
      img.src=url;
    });
  }
  function reviewCard(panel,card,hit,revision){
    const form=document.createElement('form'),details=document.createElement('div'),photo=document.createElement('img');
    const existing=!!card,base=card||{},fields=document.createElement('div');
    form.className='reference-review';form.append(details,fields,photo);
    const description=locale?.cardDescription(base)||base.description||'';
    details.textContent=existing?[cardName(card),factionName(card.faction),types[card.type],
      card.type==='unit'?[card.power,rows[card.row]].join(' · '):'',card.hero||card.ability==='hero'?t('Герой','Hero'):'',
      card.agile?t('Проворство','Agile'):'',...abilitiesOf(card).map(key=>abilityLabels[key]),
      ...((root.GwentRules?.weatherFor(card)||[]).map(key=>weatherLabels[key])),description].filter(Boolean).join(' · ')
      :t('Укажите данные с печатной карты.','Enter the details printed on the card.');
    photo.alt=t('Снимок для нового эталона','New reference preview');
    let image=hit?.preview||'',loading=false;
    photo.hidden=!image;if(image)photo.src=image;
    const file=document.createElement('input');file.type='file';file.accept='image/*';
    field(form,t('Фото всей карты крупным планом','Close-up of the whole card'),file);
    const status=document.createElement('p');status.setAttribute('role','status');
    status.textContent=t('Проверьте, что на снимке видна только эта карта целиком. Если кадр обрезан или закрыт, снимите карту отдельно.','Check that the entire card is visible by itself. If it is cut off or covered, take a separate photo.');
    const variant=document.createElement('input');variant.type='checkbox';variant.checked=!existing;
    if(existing)field(fields,t('Отдельный вариант с другими характеристиками','Separate variant with different stats'),variant);
    const editor=document.createElement('div');editor.hidden=existing;fields.append(editor);
    variant.onchange=()=>{editor.hidden=!variant.checked;};
    const name=document.createElement('input');name.value=existing?cardName(card):'';name.maxLength=160;
    field(editor,t('Название','Name'),name);
    const faction=document.createElement('input');faction.value=base.faction||'Нейтралитет';faction.maxLength=80;
    field(editor,t('Фракция','Faction'),faction);
    const type=selectField(editor,t('Тип','Type'),types,base.type||'unit');
    const row=selectField(editor,t('Ряд','Row'),rows,base.row||'melee');
    const power=document.createElement('input');power.type='number';power.min=0;power.max=999;power.value=base.power??0;
    field(editor,t('Сила','Strength'),power);
    const abilities=optionsField(editor,t('Способности','Abilities'),abilityLabels,abilitiesOf(base));
    const weather=optionsField(editor,t('Погода','Weather'),weatherLabels,root.GwentRules?.weatherFor(base)||[]);
    const flags=optionsField(editor,t('Свойства','Properties'),{hero:t('Герой','Hero'),agile:t('Проворство','Agile')},
      [base.hero||base.ability==='hero'?'hero':'',base.agile?'agile':'']);
    const descriptionInput=document.createElement('textarea');descriptionInput.value=description;
    descriptionInput.maxLength=6000;field(editor,t('Описание способности','Ability description'),descriptionInput);
    const submit=document.createElement('button');submit.textContent=t('Подтвердить карту и сохранить эталон','Confirm card and save reference');submit.disabled=!image;
    const close=document.createElement('button');close.type='button';close.textContent=t('Отмена','Cancel');
    close.onclick=()=>panel.review.replaceChildren();
    file.onchange=async()=>{
      const selected=file.files[0];if(!selected)return;
      loading=true;submit.disabled=true;
      try{image=await readPhoto(selected);photo.src=image;photo.hidden=false;}
      catch(error){status.textContent=error.message;}
      finally{loading=false;submit.disabled=!image;}
    };
    form.append(status,submit,close);panel.review.replaceChildren(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(loading||!image||submit.disabled)return;
      const selected=inputs=>inputs.filter(input=>input.checked).map(input=>input.value);
      const custom=variant.checked?{name:name.value,faction:locale?.canonicalFaction(faction.value)||faction.value,
        type:type.value,row:row.value,power:Number(power.value),description:descriptionInput.value,
        abilities:selected(abilities),weather:type.value==='weather'?selected(weather):[],
        hero:flags[0].checked,agile:flags[1].checked}:null;
      if(custom&&(!custom.name.trim()||!custom.faction.trim())){
        status.textContent=t('Укажите название и фракцию.','Enter the name and faction.');return;
      }
      submit.disabled=file.disabled=close.disabled=true;
      status.textContent=t('Сохраняю эталон…','Saving the reference…');
      try{
        await root.GwentVision.post('/api/vision/learn',{cardId:card?.id,variant:custom,image,revision},25000);
        await root.GwentRegistry?.refresh();
        panel.review.replaceChildren();
        message(t('Эталон сохранён. Камера начнёт использовать его после обновления индекса.','Reference saved. The camera will use it after the index updates.'));
      }catch(error){status.textContent=error.message;}
      finally{submit.disabled=file.disabled=close.disabled=false;}
    };
  }
  async function searchArtwork(frame,image,targets){
    const run=session;
    artworkAfter=performance.now()+4000;
    for(const [zone,panel] of targets){
      panel.looked=true;panel.lookup.disabled=true;
      panel.suggestions.textContent=t('Ищу похожие иллюстрации…','Looking for similar artwork…');
    }
    try{
      const result=await root.GwentVision.post('/api/vision/artwork',{image,previews:true,
        ...(frame.emptyReference?{reference:frame.emptyReference}:{})},25000);
      if(run!==session||trackingBlocked||latest?.revision!==frame.revision)return;
      const registry=root.GwentModel.catalog();
      for(const [zone,panel] of targets){
        if(resultPanels.get(zone.id)!==panel||!latest.occupied.some(reading=>reading.id===zone.id&&reading.occupied))continue;
        const candidates=new Map();
        for(const hit of result.suggestions.slice().sort((a,b)=>b.inliers-a.inliers)){
          const card=hit.card||registry.find(c=>c.id===hit.cardId);
          if(card&&assignZone(hit.polygon,frame.zones)?.id===zone.id&&
              !panel.matches.some(match=>samePlace(match.polygon,hit.polygon))&&!candidates.has(card.id))candidates.set(card.id,{card,hit});
        }
        panel.suggestions.textContent=candidates.size?t('Возможные карты. Выберите вариант и сверьте данные с печатной картой.','Possible matches. Choose one and check the printed details.')
          :t('Подходящих иллюстраций не найдено.','No matching artwork found.');
        for(const {card,hit} of [...candidates.values()].slice(0,3)){
          const choose=document.createElement('button');choose.type='button';choose.textContent=cardName(card);
          choose.onclick=()=>reviewCard(panel,card,hit,result.revision);panel.suggestions.append(choose);
        }
        const add=document.createElement('button');add.type='button';
        add.textContent=t('Сохранить другой эталон','Save another reference');
        add.onclick=()=>{
          const card=registry.find(c=>c.id===panel.select.value);
          reviewCard(panel,card,null,result.revision);
        };
        const create=document.createElement('button');create.type='button';create.textContent=t('Новая карта','New card');
        create.onclick=()=>reviewCard(panel,null,null,result.revision);panel.suggestions.append(add,create);
      }
    }catch(error){
      if(run===session)for(const [,panel] of targets)panel.suggestions.textContent=t('Не удалось проверить иллюстрации. Повторите поиск.','Artwork lookup failed. Try again.');
    }finally{for(const [,panel] of targets)panel.lookup.disabled=false;}
  }
  async function findArtwork(zone,panel){
    if(busy||trackingBlocked||!latest||performance.now()-lastUsable>1500)return;
    busy=true;
    try{const frame=latest;await searchArtwork(frame,await capture(frame),[[zone,panel]]);}
    catch{panel.suggestions.textContent=t('Не удалось подготовить кадр. Повторите поиск.','Could not capture a frame. Try again.');}
    finally{busy=false;}
  }
  function showResults(frame,grouped,artworkAvailable){const container=$('recognition-results'),registry=game.registry();
    const signature=registry.map(card=>[card.id,card.name,card.type,card.row,card.agile,card.abilities].join(':')).join('|');
    if(panelRegistry!==signature){panelRegistry=signature;resultPanels.clear();container.replaceChildren();}
    const visible=new Set(),targets=[];
    for(const zone of frame.zones){if(/(?:gems|deck|discard)$/.test(zone.id))continue;const matches=grouped.get(zone.id)||[],reading=frame.occupied.find(r=>r.id===zone.id),occupied=reading?.occupied;if(!matches.length&&!occupied)continue;visible.add(zone.id);
      let panel=resultPanels.get(zone.id);
      if(!panel){const div=document.createElement('div'),text=document.createElement('p'),confirm=document.createElement('button'),select=document.createElement('select'),count=document.createElement('input'),assign=document.createElement('button');div.className='recognition-result';confirm.textContent=t('Подтвердить найденные','Confirm matches');select.setAttribute('aria-label',t('Карта в зоне ','Card in zone ')+zoneLabel(zone));for(const c of registry.filter(c=>usable(c,zone)))select.append(new Option(cardName(c),c.id));if(matches[0]&&matches[0].card.type!=='leader-back')select.value=matches[0].cardId;count.type='number';count.min=1;count.max=12;count.value=1;count.style.width='50px';count.setAttribute('aria-label',t('Количество экземпляров','Number of copies'));assign.textContent=t('Задать карту и количество','Set card and quantity');
        const lookup=document.createElement('button'),suggestions=document.createElement('div'),review=document.createElement('div');
        lookup.type='button';lookup.textContent=t('Искать по иллюстрации','Find by artwork');
        suggestions.setAttribute('aria-live','polite');
        panel={div,text,confirm,matches,select,lookup,suggestions,review};
        lookup.onclick=()=>findArtwork(zone,panel);
        confirm.onclick=()=>setManual(zone,panel.matches.filter(m=>m.card.type!=='leader-back').map(m=>({cardId:m.cardId})),zoneLabel(zone)+t(': подтверждено. Автоисправления этой зоны приостановлены до её очистки.',': confirmed. Automatic corrections for this zone are paused until it is cleared.'));assign.onclick=()=>{if(!select.value)return;setManual(zone,Array.from({length:Math.min(12,Math.max(1,Number(count.value)||1))},()=>({cardId:select.value})),t('Ручная корректировка сохранена для ','Manual correction saved for ')+zoneLabel(zone)+'.');};div.append(text,confirm,lookup,suggestions,select,count,assign,review);resultPanels.set(zone.id,panel);container.append(div);}
      const covered=matches.reduce((area,match)=>area+overlap(match.polygon,zone),0)/(zone.w*zone.h);
      const unknown=occupied&&(!matches.length||reading.ratio-covered>.085);
      panel.lookup.hidden=panel.suggestions.hidden=!artworkAvailable||!unknown||manualZones.has(zone.id);
      if(panel.lookup.hidden){panel.suggestions.replaceChildren();panel.looked=false;panel.pending=0;}
      else{
        if(panel.lastCount!==matches.length||Math.abs((panel.lastRatio??reading.ratio)-reading.ratio)>.08){panel.looked=false;panel.pending=0;panel.lastRatio=reading.ratio;}
        panel.lastCount=matches.length;panel.lastRatio??=reading.ratio;
        panel.pending=(panel.pending||0)+1;
        if(!panel.looked&&panel.pending>=2&&!panel.review.childElementCount)targets.push([zone,panel]);
      }
      panel.matches=matches;panel.div.hidden=false;panel.confirm.hidden=!matches.some(m=>m.card.type!=='leader-back');const text=zoneLabel(zone)+': '+(matches.length?matches.map(m=>cardName(m.card)+(m.held?t(' · запомнена',' · remembered'):m.confirmed?'':(m.method==='template'?t(' · по рисунку',' · by emblem'):(' · '+m.inliers+t(' опор',' matches'))))+(m.confirmed?(m.card.type==='leader-back'?t(' · подтверждена',' · confirmed'):t(' · в счёте',' · counted')):t(' · ожидает подтверждения',' · awaiting confirmation'))).join(', '):t('предмет виден, карта не распознана','object detected, card unknown'))+(manualZones.has(zone.id)?t(' · ручная корректировка',' · manual correction'):'');if(panel.text.textContent!==text)panel.text.textContent=text;
    }
    for(const [id,panel] of resultPanels)if(!visible.has(id)){panel.div.hidden=true;panel.suggestions.replaceChildren();panel.looked=false;panel.pending=0;}
    const metrics=$('recognition-metrics');if(metrics?.closest('details')?.open)metrics.textContent=[...grouped.values()].flat().map(m=>cardName(m.card)+': '+(m.method==='template'?t('совпадение рисунка ','emblem match '):m.inliers+t(' опор · условная оценка ',' matches · estimate '))+Math.round(m.confidence*100)+'%'+(m.held?t(' · прошлый кадр',' · previous frame'):'')).join('; ');
    return targets;
  }
  async function scan(){if(busy)return;if(trackingBlocked){message(root.GwentTracking?.reason||t('Требуется настройка поля. Счёт сохранён.','Set up the board first. The score is saved.'));return;}if(!latest||performance.now()-lastUsable>1500){message(t('Нужен устойчивый кадр: включите камеру, сохраните пустое поле и проверьте сопровождение.','Connect the camera, capture the empty board and wait for a stable frame.'));return;}busy=true;lastScan=performance.now();schedule.record(lastScan,latest.motionSample);const run=session,frame={...latest,zones:latest.zones,occupied:latest.occupied};let stage='game';message(t('Ищу карты по изображениям…','Looking for cards…'));try{await ensureGame();stage='capture';const image=await capture(frame);if(run!==session||trackingBlocked)return;stage='server';const leaderZones=frame.zones.filter(z=>z.id.endsWith('-leader')).map(z=>[z.x,z.y,z.w,z.h]);const result=await root.GwentVision.post('/api/vision/scan',{image,leaderZones,...(frame.emptyReference?{reference:frame.emptyReference}:{})},25000);stage='apply';if(run!==session||trackingBlocked||!latest||performance.now()-lastUsable>2000||latest.revision!==frame.revision)return;if(result.references===0&&!result.artworkAvailable){$('recognition-auto').checked=false;message(t('Добавьте эталоны в разделе «Карты», чтобы включить распознавание.','Add reference images in Cards to enable recognition.'));showRecognitionIssue(t('Нет эталонов карт','No reference images'),$('recognition-status').textContent,'recognition');return;}const grouped=new Map(),updates=[];let found=0;
    for(const item of result.cards){const card=item.kind==='leader-back'?{id:item.cardId,type:'leader-back',faction:item.faction,name:t('Рубашка ','Card back · ')+factionName(item.faction)}:game.registry().find(c=>c.id===item.cardId),zone=card?assignZone(item.polygon,frame.zones,card):null;if(!card||!zone||!usable(card,zone))continue;if(!grouped.has(zone.id))grouped.set(zone.id,[]);grouped.get(zone.id).push({...item,card});found++;}
    for(const zone of frame.zones){const matches=grouped.get(zone.id)||[],occupied=frame.occupied.find(r=>r.id===zone.id)?.occupied;
      if(!result.references&&!manualZones.has(zone.id))continue;
      const reading=frame.occupied.find(r=>r.id===zone.id),empty=controlEmpty(zone.id,reading),old=stable.get(zone.id),emptyCount=empty?(old?.empty||0)+1:0;stable.set(zone.id,{...old,empty:emptyCount});if(!empty)clearedControls.delete(zone.id);
      const tracks=memory.update(zone.id,matches,frame.regionEmpty,empty),confirmed=tracks.filter(t=>t.confirmed),prior=accepted.get(zone.id)||[];
      grouped.set(zone.id,tracks);
      for(const back of confirmed.filter(m=>m.card.type==='leader-back'&&!m.held))updates.push({zoneId:zone.id,leaderBack:back.card.faction});
      if(manualZones.has(zone.id)){const count=empty?emptyCount:!occupied&&!tracks.length?(old?.empty||0)+1:0;stable.set(zone.id,{...old,empty:count});if(count>=3){await game.applyCamera(zone.id,[]);manualZones.delete(zone.id);accepted.delete(zone.id);}continue;}
      const signature=confirmed.map(m=>m.cardId).sort().join('|'),oldSignature=prior.map(m=>m.cardId).sort().join('|');
      if(signature!==oldSignature||emptyCount>=3&&!clearedControls.has(zone.id)){updates.push({zoneId:zone.id,entries:confirmed.filter(m=>m.card.type!=='leader-back').map(m=>({cardId:m.cardId}))});if(emptyCount>=3)clearedControls.add(zone.id);}
      accepted.set(zone.id,confirmed);
    }
    const audioObserved=[...grouped].map(([zoneId,tracks])=>({zoneId,entries:tracks.filter(m=>m.card.type!=='leader-back'&&!m.held&&(m.confirmed||m.inliers>=9&&m.confidence>=.75)).map(m=>({cardId:m.cardId}))}));
    stage='score';if(result.references){if(game.applyCameraBatch)await game.applyCameraBatch(updates,audioObserved);else for(const update of updates){if(update.leaderBack)await game.observeLeaderBack?.(update.zoneId.split('-')[0],update.leaderBack);else await game.applyCamera(update.zoneId,update.entries);}}if(run!==session)return;
    root.GwentTrackingMasks={revision:frame.revision,polygons:[...grouped.values()].flat().filter(m=>m.confirmed).map(m=>m.polygon)};
    root.GwentRecognitionBoxes={time:performance.now(),revision:frame.revision,boxes:[...grouped.values()].flat().map(m=>({polygon:m.polygon,name:cardName(m.card).split(' (')[0]+(m.held?t(' · память',' · remembered'):''),confidence:m.confidence,confirmed:m.confirmed,held:m.held}))};
    const elapsed=Math.round(performance.now()-lastScan),timing=Number.isFinite(result.processingMs)?t(` Сервер: ${result.processingMs} мс${result.profile?' · '+(result.profile.backend==='cuda'?'GPU':'CPU')+' (признаки '+result.profile.featuresMs+' мс, поиск '+result.profile.matchingMs+' мс)':''}; остальная задержка: ${Math.max(0,elapsed-result.processingMs)} мс.`,` Server: ${result.processingMs} ms${result.profile?' · '+(result.profile.backend==='cuda'?'GPU':'CPU')+' (features '+result.profile.featuresMs+' ms, matching '+result.profile.matchingMs+' ms)':''}. Other delay: ${Math.max(0,elapsed-result.processingMs)} ms.`):'';
    const pool=result.profile?.searchReferences??result.references,factions=result.profile?.scopeFactions||[],scopeNote=(factions.length?t('Фракции: ','Factions: ')+factions.map(factionName).join(t(' и ',' and '))+t(', нейтральные и специальные карты.',', plus neutral and special cards.'):t('Полный поиск: выберите лидеров или фракции обоих игроков на странице игры.','Full search. Choose both leaders or factions on the Game page to narrow the search.'))+(Number.isFinite(result.profile?.knownCards)?t(' Ускоренная проверка: ',' Faster verification: ')+result.profile.knownCards+t(' карт.',' cards.'):'');
    stage='display';clearRecognitionIssue('recognition');const targets=showResults(frame,grouped,result.artworkAvailable);failures=0;retryAt=0;message(t(`Найдено сейчас: ${found}. В памяти и счёте: ${[...accepted.values()].flat().length}. Эталонов в поиске: ${pool} из ${result.references}. ${scopeNote}${timing} ${schedule.mode}. Подтверждение каждой карты: 2–4 проверки; удаление — только после трёх проверок пустого места.`,`Found: ${found}. Remembered and counted: ${[...accepted.values()].flat().length}. References searched: ${pool} of ${result.references}. ${scopeNote}${timing} ${schedule.mode}. Cards are confirmed after 2–4 checks. A card is removed after three checks show its place is empty.`),schedule.mode);scanStats(found,[...accepted.values()].flat().length,elapsed);
    if(targets.length&&performance.now()>=artworkAfter)await searchArtwork(frame,image,targets);
  }catch(error){if(run!==session)return;reportError(stage,error);if(stage==='score')accepted.clear();if((stage==='server'||stage==='score')&&!error.permanent&&error.retryable!==false){failures++;const seconds=Math.min(10,2*failures);retryAt=performance.now()+seconds*1000;message(t(`Временный сбой связи с сервером. Счёт сохранён. ${$('recognition-auto').checked?'Повторю поиск через '+seconds+' с.':'Нажмите «Распознать кадр» для повтора.'}`,`Temporary server connection problem. The score is saved. ${$('recognition-auto').checked?'Retrying in '+seconds+' s.':'Choose Scan frame to retry.'}`));}else{message(t('Ошибка обработки карты (','Card processing error (')+({game:t('модуль игры','game module'),capture:t('подготовка кадра','frame capture'),server:t('ответ сервера','server response'),apply:t('сопоставление','matching'),score:t('пересчёт','score update'),display:t('список карт','card list')}[stage]||stage)+'): '+error.message+t('. Откройте «Диагностика камеры → Подробности последней ошибки».','. Open Camera diagnostics → Latest error details.'));$('recognition-auto').checked=false;}showRecognitionIssue(t('Проверьте распознавание','Check recognition'),$('recognition-status').textContent,'recognition');}finally{busy=false;}}
  $('recognition-once').onclick=scan;$('recognition-pause').onclick=()=>{session++;resumeAfterTracking=false;$('recognition-auto').checked=false;stable.clear();message(t('Автоперенос приостановлен.','Automatic scoring paused.'));};
  root.addEventListener('gwent-round-reset',event=>{
    session++;scanStats('—','—','—');clearRecognitionIssue('recognition');
    const startRound=event.detail?.startRound===true;
    resumeAfterTracking=startRound&&trackingBlocked;
    $('recognition-auto').checked=startRound&&!trackingBlocked;
    stable.clear();manualZones.clear();accepted.clear();memory.clear();clearedControls.clear();
    schedule.reset();failures=0;retryAt=0;artworkAfter=0;
    root.GwentTrackingMasks=null;root.GwentRecognitionBoxes=null;resultPanels.clear();$('recognition-results').replaceChildren();
    message(startRound?(trackingBlocked
      ?t('Распознавание запустится, когда камера получит устойчивый кадр поля.','Recognition will start when the camera has a stable view of the board.')
      :t('Автоматическое распознавание включено.','Automatic recognition is on.'))
      :t('Распознавание приостановлено. Подготовьте поле к следующему раунду.','Recognition is paused. Prepare the board for the next round.'));
  });
})(globalThis);
