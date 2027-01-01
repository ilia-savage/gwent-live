(function(root){
  const locale=root.GwentLocale,t=locale?.text||((english)=>english),zoneLabel=locale?.zoneLabel||((zone)=>zone.label);
  const cardName=locale?.cardName||((card)=>card.name),factionName=locale?.faction||((name)=>name);
  function polygonArea(points){return Math.abs(points.reduce((sum,p,i)=>{const q=points[(i+1)%points.length];return sum+p[0]*q[1]-q[0]*p[1];},0))/2;}
  function overlap(polygon,zone){let points=polygon.map(p=>[...p]);for(const [axis,bound,sign] of [[0,zone.x,1],[0,zone.x+zone.w,-1],[1,zone.y,1],[1,zone.y+zone.h,-1]]){const out=[];for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length],insideA=(a[axis]-bound)*sign>=0,insideB=(b[axis]-bound)*sign>=0;if(insideA)out.push(a);if(insideA!==insideB){const t=(bound-a[axis])/(b[axis]-a[axis]);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);}}points=out;if(!points.length)return 0;}return polygonArea(points);}
  function usable(card,zone){if(zone.id.endsWith('-deck')||zone.id.endsWith('-discard'))return false;if(zone.id.endsWith('-leader'))return card.type==='leader'||card.type==='leader-back';if(zone.id.endsWith('-weather'))return card.type==='weather'||card.type==='special';if(zone.id.endsWith('-horn'))return card.type==='special'&&(card.abilities||[]).some(a=>a==='horn'||a==='mardroeme');const row=zone.id.split('-')[1];return card.type==='unit'&&(card.row===row||card.agile&&['melee','ranged'].includes(row))||card.type==='special'&&(GwentRules.isDecoy(card)||GwentRules.isScorch(card));}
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
    return Math.sqrt(error/4)<Math.sqrt(area)*.02;
  }
  const isDecoy=card=>card?.type==='special'&&GwentRules.isDecoy(card);
  const confirmationInterval=300;
  class ScanSchedule{
    constructor(){this.reset();}
    reset(){this.followUps=0;this.pending=false;this.last=-Infinity;this.baseline=null;this.burstUntil=-Infinity;this.mode=t("fast scan");}
    changed(sample){if(!this.baseline||sample.length!==this.baseline.length)return true;let offset=0;for(let i=0;i<sample.length;i++)offset+=sample[i]-this.baseline[i];offset=Math.max(-25,Math.min(25,offset/sample.length));let changed=0;for(let i=0;i<sample.length;i++)if(Math.abs(sample[i]-this.baseline[i]-offset)>12)changed++;return changed>Math.max(8,sample.length*.003);}
    due(now,sample,fallback=450){
      const motion=sample&&this.changed(sample);
      if(motion)this.burstUntil=now+2400;
      const active=now<this.burstUntil;
      const confirming=this.pending&&this.followUps>0;
      this.mode=active||confirming?t("fast scan"):t("board still · reduced scan rate");
      const interval=confirming?confirmationInterval:!sample?fallback:active?600:2500;
      return now-this.last>=interval;
    }
    record(now,sample){
      // Budget one five-scan window per change. Noise on a still board must back off.
      if(this.last===-Infinity||sample&&this.changed(sample)){
        this.followUps=4;
        if(!this.baseline)this.burstUntil=now+2400;
      }else if(this.followUps>0)this.followUps--;
      this.pending=false;
      this.last=now;
      this.baseline=sample?Uint8Array.from(sample):null;
    }
    catchUp(now,frameTime){
      // A fresh frame may have arrived while the server was busy.
      return this.pending&&this.followUps>0&&frameTime-this.last>=confirmationInterval&&now-frameTime<confirmationInterval;
    }
    observe(tracks){
      for(const track of tracks){
        if(track.manual)continue;
        // A small change may fall below the board-wide motion threshold.
        if(track.history.length===1&&track.history[0])this.followUps=4;
        const recent=track.history.slice(-2);
        if(recent.some(id=>id&&(!track.confirmed||id!==track.cardId)))this.pending=true;
      }
    }
  }
  class CardMemory {
    constructor(){this.zones=new Map();this.tick=0;this.nextId=1;}
    // Stage changes until the score server accepts this exact row snapshot.
    edit(zoneId,target,card,copies=1){
      const tracks=this.zones.get(zoneId)||[];
      const next=tracks.map(track=>({...track}));
      if(target){
        const i=next.findIndex(track=>track.trackId===target);
        if(i<0)return null;
        const track=next[i];
        if(!card){
          if(!track.manual)return null;
          if(track.unplaced)next.splice(i,1);
          else Object.assign(track,{manual:false,history:[],alias:null});
        }else{
          Object.assign(track,{manual:true,alias:track.alias||track.cardId,card,cardId:card.id,confirmed:true,history:[],method:null});
        }
      }else if(card){
        for(let i=0;i<copies;i++)next.push({trackId:this.nextId++,manual:true,unplaced:true,
          card,cardId:card.id,confirmed:true,history:[],emptyCount:0,held:false});
      }
      return next;
    }
    clear(){this.zones.clear();this.tick=0;}
    update(zoneId,matches,regionEmpty,slotEmpty=false,zoneEmpty=false,now){
      const empty=slotEmpty&&/-(?:horn|weather)$/.test(zoneId);if(empty)matches=[];
      const all=this.zones.get(zoneId)||[];
      const tracks=all.filter(t=>!t.unplaced),unplaced=all.filter(t=>t.unplaced);
      const used=new Set();const tick=++this.tick;
      // Match identities across the entire row before considering a different
      // identity at the old position. Distance alone must not create a copy.
      const assigned=new Map();
      function pair(predicate){
        const candidates=[];
        for(const match of matches){
          if(assigned.has(match))continue;
          for(const track of tracks){
            if(used.has(track)||!predicate(track,match))continue;
            candidates.push({match,track,distance:polygonDistance(track.polygon,match.polygon)});
          }
        }
        // A one-frame duplicate must not steal later observations from a scored card.
        candidates.sort((a,b)=>Number(b.track.confirmed)-Number(a.track.confirmed)||a.distance-b.distance);
        for(const {match,track} of candidates){
          if(assigned.has(match)||used.has(track))continue;
          assigned.set(match,track);
          used.add(track);
        }
      }
      // A correction can follow either the observed or the corrected identity.
      // Reserve nearby copies before accepting an arbitrary jump across the row.
      const identity=(t,m)=>t.cardId===m.cardId||(t.manual&&t.alias===m.cardId);
      pair((t,m)=>identity(t,m)&&samePlace(t.polygon,m.polygon));
      pair(identity);
      // A nearby new card may cover a confirmed card; proximity alone must
      // not replace that card's identity. Reserve identity correction for an
      // essentially unchanged footprint, or for not-yet-confirmed tracks.
      pair((t,m)=>samePlace(t.polygon,m.polygon)&&
        (!t.confirmed||sameFootprint(t.polygon,m.polygon))&&
        !(t.confirmed&&t.card?.type==='unit'&&isDecoy(m.card)));
      for(const match of matches){
        let track=assigned.get(match);
        if(!track){
          const index=unplaced.findIndex(t=>t.cardId===match.cardId);
          track=index>=0?unplaced.splice(index,1)[0]:{...match,trackId:this.nextId++,confirmed:false,history:[],emptyCount:0};
          tracks.push(track);
        }
        used.add(track);track.emptyCount=0;track.emptySince=null;track.seen=tick;
        if(track.manual){
          const polygon=track.unplaced?match.polygon:steadyPolygon(track.polygon,match.polygon);
          Object.assign(track,{polygon,unplaced:false,held:false,inliers:match.inliers,confidence:match.confidence});
          continue;
        }
        if(track.confirmed&&track.cardId===match.cardId)track.held=false;
        track.history=[...track.history,match.cardId].slice(-5);
        const count=track.history.filter(id=>id===match.cardId).length,required=match.method==='retail-art'?4:match.method==='template'?3:match.inliers>=12&&match.confidence>=.79?2:match.inliers<7?4:3;
        if(count>=required){const polygon=track.confirmed&&track.cardId===match.cardId?steadyPolygon(track.polygon,match.polygon):match.polygon;Object.assign(track,match,{method:match.method,polygon,confirmed:true,held:false});}
        else if(!track.confirmed)Object.assign(track,match,{held:false});
      }
      // Faster positive checks must not shorten the old three-scan removal window.
      function checkEmpty(track,vacant){
        track.emptyCount=vacant?track.emptyCount+1:0;
        track.emptySince=vacant?(track.emptySince??now):null;
      }
      for(const track of tracks)if(!used.has(track)){
        track.history=[...track.history,null].slice(-5);
        track.held=true;
        checkEmpty(track,empty||regionEmpty?.(track.polygon)===true);
      }
      // A manually added unknown has no reliable footprint until the camera sees it.
      for(const track of unplaced){
        checkEmpty(track,zoneEmpty||empty);
        tracks.push(track);
      }
      const kept=tracks.filter(t=>t.emptyCount<3||(t.confirmed&&Number.isFinite(now)&&now-t.emptySince<1200));
      this.zones.set(zoneId,kept);
      return kept.map(t=>({...t}));
    }
  }
  const api={assignZone,overlap,remember,CardMemory,controlEmpty,ScanSchedule,steadyPolygon};root.GwentRecognition=api;if(typeof module!=='undefined')module.exports=api;
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id);
  let game;
  async function ensureGame(){
    if(typeof root.GwentGame?.applyCamera!=='function'){
      await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='./'+(root.location?.pathname?.endsWith('/camera.html')?'camera-game.js':'app.js')+'?retry='+Date.now();script.onload=resolve;script.onerror=()=>reject(new Error(t("Could not load the game module. Reload the page.")));document.head.append(script);});
    }
    game=root.GwentGame;
    if(typeof game?.applyCamera!=='function'||typeof game?.registry!=='function')throw new Error(t("The game module could not start. Reload the page. Your board setup is saved."));
  }
  let latest=null,busy=false,lastScan=0,session=0,lastUsable=0,failures=0,retryAt=0;const stable=new Map(),accepted=new Map(),memory=new CardMemory(),clearedControls=new Set(),schedule=new ScanSchedule();
  function message(text,brief=text){$('recognition-status').textContent=text;const feedback=$('recognition-feedback');if(feedback)feedback.textContent=brief;}
  function scanStats(found,counted,elapsed){for(const [id,value] of [['recognition-found',found],['recognition-counted',counted],['recognition-latency',elapsed]]){const el=$(id);if(el)el.textContent=value;}}
  let recognitionIssue=null;
  function showRecognitionIssue(title,text,key){const panel=$('recognition-issue');if(!panel)return;recognitionIssue=key;$('recognition-issue-title').textContent=title;$('recognition-issue-text').textContent=text;panel.hidden=false;}
  function clearRecognitionIssue(key){if(recognitionIssue!==key)return;const panel=$('recognition-issue');if(panel)panel.hidden=true;recognitionIssue=null;}
  function trackingAdvice(info){
    if(info.state==='ready'){clearRecognitionIssue('tracking');return;}
    if(info.state==='setup'){clearRecognitionIssue('tracking');return;}
    const text=info.state==='locked'?t("Board lost. Load the last setup if the camera and board are unchanged, or set up again. The score is saved.")
      :info.state==='paused'?t("Connect the camera to resume recognition. Your score and setup are saved.")
      :t("Bring the whole board into view, move your hands away and keep the camera still. Recognition resumes after alignment.");
    showRecognitionIssue(info.state==='paused'?t("Camera stopped"):t("Checking board alignment"),text,'tracking');
  }
  root.addEventListener('gwent-camera-error',event=>showRecognitionIssue(t("Camera unavailable"),event.detail.message,'tracking'));
  function reportError(stage,error){const detail={stage,name:error.name||'Error',message:error.message,stack:error.stack||''};(root.GwentVision??={}).lastError=detail;const output=$('vision-error-detail'),panel=$('vision-errors');if(output&&panel){output.textContent=new Date().toLocaleTimeString(document.documentElement.lang)+' · '+JSON.stringify(detail,null,2);panel.hidden=false;}}
  let trackingBlocked=!!root.GwentTracking&&root.GwentTracking.state!=='ready',resumeAfterTracking=false;
  function trackingStatus(info){trackingAdvice(info);const blocked=info.state!=='ready';if(blocked){resumeAfterTracking||=$('recognition-auto').checked;$('recognition-auto').checked=false;session++;latest=null;root.GwentRecognitionBoxes=null;message(info.reason||t("Set up the board first. The score is saved."));}else if(resumeAfterTracking){$('recognition-auto').checked=true;resumeAfterTracking=false;message(t("Tracking recovered. Automatic recognition has resumed."));}trackingBlocked=blocked;if(blocked)schedule.reset();$('recognition-auto').disabled=blocked;$('recognition-once').disabled=blocked;}
  root.addEventListener('gwent-tracking-status',event=>trackingStatus(event.detail));if(root.GwentTracking)trackingStatus(root.GwentTracking);
  const scanInterval=/\.home$|^localhost$|^192\.168\./.test(root.location?.hostname||'')?450:1800;
  root.addEventListener('gwent-camera-frame',event=>{latest=event.detail;lastUsable=performance.now();if($('recognition-auto').checked&&!busy&&schedule.due(performance.now(),latest.motionSample,scanInterval)&&performance.now()>=retryAt)scan();});
  let captureCanvas;
  async function capture(frame){const source=frame.recognitionCanvas?.()||frame.canvas,canvas=captureCanvas??=document.createElement('canvas');if(canvas.width!==source.width)canvas.width=source.width;if(canvas.height!==source.height)canvas.height=source.height;const context=canvas.getContext('2d'),s=frame.shift;context.save?.();context.fillStyle='#210f0c';context.fillRect(0,0,canvas.width,canvas.height);context.translate(canvas.width/2,canvas.height/2);context.rotate(-(s.angle||0)*Math.PI/180);context.translate(-canvas.width/2-s.dx*canvas.width/96,-canvas.height/2-s.dy*canvas.height/136);context.drawImage(source,0,0);context.restore?.();if(!canvas.toBlob||!root.FileReader)return canvas.toDataURL('image/jpeg',.94);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94));if(!blob)throw new Error(t("Could not prepare the camera frame."));return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}

  let scanWork,savingCorrection=false;
  function scan(){
    if(!busy&&!savingCorrection){
      const run=session;
      scanWork=scanFrame().then(()=>{
        const now=performance.now();
        if(run===session&&latest&&!trackingBlocked&&$('recognition-auto').checked&&
            now>=retryAt&&schedule.catchUp(now,lastUsable))scan();
      });
    }
    return scanWork;
  }
  async function setManual(zone,panel,release=false){
    if(savingCorrection)return;
    const run=session,target=Number(panel.target.value);
    const card=release?null:game.registry().find(c=>c.id===panel.select.value);
    if(!panel.target.value||(!release&&!card))return;
    const copies=Math.min(12,Math.max(1,Math.floor(Number(panel.count.value)||1)));
    savingCorrection=true;
    try{
      // Let any in-flight frame finish before reading the rest of the row.
      await scanWork;
      if(run!==session||resultPanels.get(zone.id)!==panel)return;
      const next=memory.edit(zone.id,target,card,copies);
      if(!next){message(t("Select a card to correct."));return;}
      const confirmed=next.filter(m=>m.confirmed);
      const entries=confirmed.filter(m=>m.card.type!=='leader-back').map(m=>({cardId:m.cardId}));
      if(entries.length>12){message(t("Up to 12 cards per zone."));return;}
      await game.applyCamera(zone.id,entries);
      if(run!==session)return;
      memory.zones.set(zone.id,next);
      accepted.set(zone.id,confirmed.map(track=>({...track})));
      panel.target.value='';
      renderMatches(panel,zone,next);
      message(t("Manual correction saved for ")+zoneLabel(zone)+'.');
    }catch(error){
      reportError('score',error);
      message(t("Could not save the correction on the server: ")+error.message);
    }finally{savingCorrection=false;}
  }
  function updateControls(panel,selectCard=false){
    const {target,select,count,assign,release,matches}=panel;
    const track=matches.find(m=>m.trackId===Number(target.value));
    if(selectCard&&track)select.value=track.cardId;
    count.hidden=target.value!=='0';
    select.hidden=!target.value&&!panel.choosingReference;
    assign.hidden=!target.value;
    assign.textContent=track?t("Confirm this card"):t("Add card");
    release.hidden=!track?.manual;
    release.textContent=track?.unplaced?t("Remove card"):t("Resume automatic recognition");
  }
  function renderMatches(panel,zone,matches){
    panel.matches=matches;
    const {target,text}=panel;
    const options=matches.filter(m=>m.card.type!=='leader-back').map(m=>{
      const center=m.polygon?.reduce((sum,p)=>sum+p[0]/m.polygon.length,0);
      const position=center==null?'':Math.min(100,Math.max(0,Math.round(100*(center-zone.x)/zone.w)))+'% · ';
      return [m.trackId,position+cardName(m.card)+(m.manual?t(" · manual correction"):'')];
    });
    // Keep the selection attached to a physical track when card order changes.
    const signature=JSON.stringify(options);
    if(signature!==panel.signature&&document.activeElement!==target){
      const id=target.value;
      target.replaceChildren(new Option(t("Select a card to correct."),''));
      for(const [key,label] of options)target.append(new Option(label,key));
      target.append(new Option(t("Add an unidentified card"),'0'));
      target.value=options.some(([key])=>String(key)===id)||id==='0'?id:'';
      panel.signature=signature;
    }
    updateControls(panel);
    const labels=matches.map(m=>cardName(m.card)
      +(m.manual?t(" · manual correction"):m.method==='retail-art'?t(" · retail artwork"):'')
      +(m.held?t(" · remembered"):m.confirmed?'':m.method==='template'?t(" · by emblem"):' · '+m.inliers+t(" matches"))
      +(m.confirmed?(m.card.type==='leader-back'?t(" · confirmed"):t(" · counted")):t(" · awaiting confirmation")));
    const summary=zoneLabel(zone)+': '+(labels.join(', ')||t("object detected, card unknown"));
    if(text.textContent!==summary)text.textContent=summary;
  }
  function resultPanel(zone,registry){
    const div=document.createElement('div'),text=document.createElement('p');
    div.className='recognition-result';
    const controls=document.createElement('div'),target=document.createElement('select');
    controls.className='card-correction';
    target.setAttribute('aria-label',t("Card to correct · position from the left"));
    const select=document.createElement('select'),count=document.createElement('input');
    select.setAttribute('aria-label',t("Card in zone ")+zoneLabel(zone));
    for(const c of registry.filter(c=>c.type!=='leader-back'&&usable(c,zone)))select.append(new Option(cardName(c),c.id));
    count.type='number';count.min=1;count.max=12;count.value=1;
    count.setAttribute('aria-label',t("Number of copies"));
    const assign=document.createElement('button'),release=document.createElement('button');
    const lookup=document.createElement('button'),suggestions=document.createElement('div'),review=document.createElement('div');
    assign.type=release.type=lookup.type='button';
    lookup.textContent=t("Find by artwork");
    suggestions.setAttribute('aria-live','polite');
    const panel={div,text,target,select,count,assign,release,lookup,suggestions,review,matches:[]};
    target.onchange=()=>{
      panel.choosingReference=false;
      count.value=1;
      updateControls(panel,true);
    };
    assign.onclick=()=>setManual(zone,panel);
    release.onclick=()=>setManual(zone,panel,true);
    lookup.onclick=()=>findArtwork(zone,panel);
    controls.append(target,select,count,assign,release);
    div.append(text,controls,lookup,suggestions,review);
    return panel;
  }
  const resultPanels=new Map();let panelRegistry,artworkAfter=0;
  const abilityLabels={
    spy:t("Spy"),medic:t("Medic"),bond:t("Tight Bond"),
    morale:t("Morale Boost"),horn:t("Horn"),muster:t("Muster"),
    scorch:t("Scorch"),berserker:t("Berserker"),mardroeme:t("Mardroeme")
  };
  const weatherLabels={frost:t("Biting Frost", {}, "recognition"),fog:t("Impenetrable Fog", {}, "recognition"),
    rain:t("Torrential Rain"),clear:t("Clear Weather", {}, "recognition")};
  const types={unit:t("Unit"),special:t("Special", {}, "recognition"),weather:t("Weather"),leader:t("Leader")};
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
      img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error(t("Could not open the photo.", {}, "recognition")));};
      img.src=url;
    });
  }
  function reviewCard(panel,card,hit,revision){
    const form=document.createElement('form'),details=document.createElement('div'),photo=document.createElement('img');
    const existing=!!card,base=card||{},fields=document.createElement('div');
    form.className='reference-review';form.append(details,fields,photo);
    const description=locale?.cardDescription(base)||base.description||'';
    details.textContent=existing?[cardName(card),factionName(card.faction),types[card.type],
      card.type==='unit'?[card.power,rows[card.row]].join(' · '):'',card.hero||card.ability==='hero'?t("Hero"):'',
      card.agile?t("Agile"):'',...abilitiesOf(card).map(key=>abilityLabels[key]),
      ...((root.GwentRules?.weatherFor(card)||[]).map(key=>weatherLabels[key])),description].filter(Boolean).join(' · ')
      :t("Enter the details printed on the card.");
    photo.alt=t("New reference preview");
    let image=hit?.preview||'',loading=false;
    photo.hidden=!image;if(image)photo.src=image;
    const file=document.createElement('input');file.type='file';file.accept='image/*';
    field(form,t("Close-up of the whole card"),file);
    const status=document.createElement('p');status.setAttribute('role','status');
    status.textContent=t("Check that the entire card is visible by itself. If it is cut off or covered, take a separate photo.");
    const variant=document.createElement('input');variant.type='checkbox';variant.checked=!existing;
    if(existing)field(fields,t("Separate variant with different stats"),variant);
    const editor=document.createElement('div');editor.hidden=existing;fields.append(editor);
    variant.onchange=()=>{editor.hidden=!variant.checked;};
    const name=document.createElement('input');name.value=existing?cardName(card):'';name.maxLength=160;
    field(editor,t("Name"),name);
    const faction=document.createElement('input');faction.value=factionName(base.faction||'Neutral');faction.maxLength=80;
    field(editor,t("Faction"),faction);
    const type=selectField(editor,t("Type"),types,base.type||'unit');
    const row=selectField(editor,t("Row"),rows,base.row||'melee');
    const power=document.createElement('input');power.type='number';power.min=0;power.max=999;power.value=base.power??0;
    field(editor,t("Strength"),power);
    const abilities=optionsField(editor,t("Abilities"),abilityLabels,abilitiesOf(base));
    const weather=optionsField(editor,t("Weather"),weatherLabels,root.GwentRules?.weatherFor(base)||[]);
    const flags=optionsField(editor,t("Properties"),{hero:t("Hero"),agile:t("Agile")},
      [base.hero||base.ability==='hero'?'hero':'',base.agile?'agile':'']);
    const descriptionInput=document.createElement('textarea');descriptionInput.value=description;
    descriptionInput.maxLength=6000;field(editor,t("Ability description"),descriptionInput);
    const submit=document.createElement('button');submit.textContent=t("Confirm card and save reference");submit.disabled=!image;
    const close=document.createElement('button');close.type='button';close.textContent=t("Cancel");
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
        status.textContent=t("Enter the name and faction.");return;
      }
      submit.disabled=file.disabled=close.disabled=true;
      status.textContent=t("Saving the reference…");
      try{
        await root.GwentVision.post('/api/vision/learn',{cardId:card?.id,variant:custom,image,revision},25000);
        await root.GwentRegistry?.refresh();
        panel.review.replaceChildren();
        message(t("Reference saved. The camera will use it after the index updates."));
      }catch(error){status.textContent=error.message;}
      finally{submit.disabled=file.disabled=close.disabled=false;}
    };
  }
  async function searchArtwork(frame,image,targets){
    const run=session;
    artworkAfter=performance.now()+4000;
    for(const [zone,panel] of targets){
      panel.looked=true;panel.lookup.disabled=true;
      panel.suggestions.textContent=t("Looking for similar artwork…");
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
          const card=root.GwentCatalogView.artworkCandidate(hit,registry,result.referenceProfile,locale.language);
          if(card&&assignZone(hit.polygon,frame.zones)?.id===zone.id&&
              !panel.matches.some(match=>match.polygon&&samePlace(match.polygon,hit.polygon))&&!candidates.has(card.id))candidates.set(card.id,{card,hit});
        }
        panel.suggestions.textContent=candidates.size?t("Possible matches. Choose one and check the printed details.")
          :t("No matching artwork found.");
        for(const {card,hit} of [...candidates.values()].slice(0,3)){
          const choose=document.createElement('button');choose.type='button';choose.textContent=cardName(card);
          choose.onclick=()=>reviewCard(panel,card,hit,result.revision);panel.suggestions.append(choose);
        }
        const add=document.createElement('button');add.type='button';
        add.textContent=t("Save another reference");
        add.onclick=()=>{
          if(panel.select.hidden){
            panel.choosingReference=true;
            updateControls(panel);
            panel.select.focus();
            return;
          }
          const card=registry.find(c=>c.id===panel.select.value);
          reviewCard(panel,card,null,result.revision);
        };
        const create=document.createElement('button');create.type='button';create.textContent=t("New card");
        create.onclick=()=>reviewCard(panel,null,null,result.revision);panel.suggestions.append(add,create);
      }
    }catch(error){
      if(run===session)for(const [,panel] of targets)panel.suggestions.textContent=t("Artwork lookup failed. Try again.");
    }finally{for(const [,panel] of targets)panel.lookup.disabled=false;}
  }
  async function findArtwork(zone,panel){
    if(busy||trackingBlocked||!latest||performance.now()-lastUsable>1500)return;
    busy=true;
    try{const frame=latest;await searchArtwork(frame,await capture(frame),[[zone,panel]]);}
    catch{panel.suggestions.textContent=t("Could not capture a frame. Try again.");}
    finally{busy=false;}
  }
  function showResults(frame,grouped,artworkAvailable){const container=$('recognition-results'),registry=game.registry();
    const signature=registry.map(card=>[card.id,card.name,card.type,card.row,card.agile,card.abilities].join(':')).join('|');
    if(panelRegistry!==signature){panelRegistry=signature;resultPanels.clear();container.replaceChildren();}
    const visible=new Set(),targets=[];
    for(const zone of frame.zones){if(/(?:gems|deck|discard)$/.test(zone.id))continue;const matches=grouped.get(zone.id)||[],reading=frame.occupied.find(r=>r.id===zone.id),occupied=reading?.occupied;if(!matches.length&&!occupied)continue;visible.add(zone.id);
      let panel=resultPanels.get(zone.id);
      if(!panel){
        panel=resultPanel(zone,registry);
        resultPanels.set(zone.id,panel);
        container.append(panel.div);
      }
      panel.div.hidden=false;
      renderMatches(panel,zone,matches);
      const covered=matches.reduce((area,match)=>area+(match.polygon?overlap(match.polygon,zone):0),0)/(zone.w*zone.h);
      const unknown=occupied&&(!matches.length||reading.ratio-covered>.085);
      panel.lookup.hidden=panel.suggestions.hidden=!artworkAvailable||!unknown;
      if(panel.lookup.hidden){panel.choosingReference=false;panel.suggestions.replaceChildren();panel.looked=false;panel.pending=0;}
      else{
        if(panel.lastCount!==matches.length||Math.abs((panel.lastRatio??reading.ratio)-reading.ratio)>.08){panel.looked=false;panel.pending=0;panel.lastRatio=reading.ratio;}
        panel.lastCount=matches.length;panel.lastRatio??=reading.ratio;
        panel.pending=(panel.pending||0)+1;
        if(!panel.looked&&panel.pending>=2&&!panel.review.childElementCount)targets.push([zone,panel]);
      }
    }
    for(const [id,panel] of resultPanels)if(!visible.has(id)){panel.div.hidden=true;panel.suggestions.replaceChildren();panel.looked=false;panel.pending=0;}
    const metrics=$('recognition-metrics');if(metrics?.closest('details')?.open)metrics.textContent=[...grouped.values()].flat().filter(m=>!m.unplaced).map(m=>cardName(m.card)+': '+(m.method==='template'?t("emblem match "):m.inliers+t(" matches · estimate "))+Math.round(m.confidence*100)+'%'+(m.held?t(" · previous frame"):'')).join('; ');
    return targets;
  }
  let profileReady=false;
  async function ensureProfile(){
    if(profileReady||!root.GwentPreferences)return;
    await root.GwentPreferences.referenceProfile();
    profileReady=true;
  }
  async function scanFrame(){if(busy)return;if(trackingBlocked){message(root.GwentTracking?.reason||t("Set up the board first. The score is saved.", {}, "recognition"));return;}if(!latest||performance.now()-lastUsable>1500){message(t("Connect the camera, capture the empty board and wait for a stable frame."));return;}busy=true;lastScan=performance.now();schedule.record(lastScan,latest.motionSample);const run=session,frame={...latest,zones:latest.zones,occupied:latest.occupied};let stage='game';message(t("Looking for cards…"));try{await ensureGame();stage='server';await ensureProfile();stage='capture';const image=await capture(frame);if(run!==session||trackingBlocked)return;stage='server';const leaderZones=frame.zones.filter(z=>z.id.endsWith('-leader')).map(z=>[z.x,z.y,z.w,z.h]);const result=await root.GwentVision.post('/api/vision/scan',{image,leaderZones,...(frame.emptyReference?{reference:frame.emptyReference}:{})},25000);stage='apply';if(run!==session||trackingBlocked||!latest||performance.now()-lastUsable>2000||latest.revision!==frame.revision)return;if(!result.references&&!result.retailIllustrations&&!result.artworkAvailable){$('recognition-auto').checked=false;message(t("Add reference images in Cards to enable recognition."));showRecognitionIssue(t("No reference images"),$('recognition-status').textContent,'recognition');return;}const grouped=new Map(),updates=[];let found=0;
    for(const item of result.cards){const card=item.kind==='leader-back'?{id:item.cardId,type:'leader-back',faction:item.faction,name:t("Card back · ")+factionName(item.faction)}:game.registry().find(c=>c.id===item.cardId),zone=card?assignZone(item.polygon,frame.zones,card):null;if(!card||!zone||!usable(card,zone))continue;if(!grouped.has(zone.id))grouped.set(zone.id,[]);grouped.get(zone.id).push({...item,card});found++;}
    for(const zone of frame.zones){const matches=grouped.get(zone.id)||[],occupied=frame.occupied.find(r=>r.id===zone.id)?.occupied;
      if(!result.references&&!result.retailIllustrations&&!memory.zones.has(zone.id))continue;
      const reading=frame.occupied.find(r=>r.id===zone.id),empty=controlEmpty(zone.id,reading),old=stable.get(zone.id),emptyCount=empty?(old?.empty||0)+1:0;stable.set(zone.id,{...old,empty:emptyCount});if(!empty)clearedControls.delete(zone.id);
      const tracks=memory.update(zone.id,matches,frame.regionEmpty,empty,occupied===false&&reading.ratio<.035&&!matches.length,$('recognition-auto').checked?lastScan:undefined),confirmed=tracks.filter(t=>t.confirmed),prior=accepted.get(zone.id)||[];
      schedule.observe(tracks);
      grouped.set(zone.id,tracks);
      for(const back of confirmed.filter(m=>m.card.type==='leader-back'&&!m.held))updates.push({zoneId:zone.id,leaderBack:back.card.faction});
      const signature=confirmed.map(m=>m.cardId).sort().join('|'),oldSignature=prior.map(m=>m.cardId).sort().join('|');
      if(signature!==oldSignature||emptyCount>=3&&!clearedControls.has(zone.id)){updates.push({zoneId:zone.id,entries:confirmed.filter(m=>m.card.type!=='leader-back').map(m=>({cardId:m.cardId}))});if(emptyCount>=3)clearedControls.add(zone.id);}
      accepted.set(zone.id,confirmed);
    }
    const audioObserved=[...grouped].map(([zoneId,tracks])=>({zoneId,entries:tracks.filter(m=>m.card.type!=='leader-back'&&!m.held&&(m.confirmed||m.method!=='retail-art'&&m.inliers>=9&&m.confidence>=.75)).map(m=>({cardId:m.cardId}))}));
    stage='score';if(result.references||result.retailIllustrations||updates.length){if(game.applyCameraBatch)await game.applyCameraBatch(updates,audioObserved);else for(const update of updates){if(update.leaderBack)await game.observeLeaderBack?.(update.zoneId.split('-')[0],update.leaderBack);else await game.applyCamera(update.zoneId,update.entries);}}if(run!==session)return;
    root.GwentTrackingMasks={revision:frame.revision,polygons:[...grouped.values()].flat().filter(m=>m.confirmed&&m.polygon).map(m=>m.polygon)};
    root.GwentRecognitionBoxes={time:performance.now(),revision:frame.revision,boxes:[...grouped.values()].flat().filter(m=>m.polygon).map(m=>({polygon:m.polygon,name:cardName(m.card).split(' (')[0]+(m.held?t(" · remembered", {}, "recognition"):''),confidence:m.confidence,confirmed:m.confirmed,held:m.held}))};
    const elapsed=Math.round(performance.now()-lastScan),timing=Number.isFinite(result.processingMs)?t(" Server: {processingMs} ms{profile}. Other delay: {delay} ms.", {processingMs: result.processingMs, profile: result.profile ? t(' · {backend} (features {features} ms, matching {matching} ms)', {backend: result.profile.backend==='cuda'?'GPU':'CPU', features: result.profile.featuresMs, matching: result.profile.matchingMs}) : '', delay: Math.max(0,elapsed-result.processingMs)}):'';
    const pool=result.profile?.searchReferences??result.references,factions=result.profile?.scopeFactions||[],scopeNote=(factions.length?t("Factions: ")+factions.map(factionName).join(t(" and "))+t(", plus neutral and special cards."):t("Full search. Choose both leaders or factions on the Game page to narrow the search."))+(Number.isFinite(result.profile?.knownCards)?t(" Faster verification: ")+result.profile.knownCards+t(" cards."):'');
    stage='display';clearRecognitionIssue('recognition');const targets=showResults(frame,grouped,result.artworkAvailable);failures=0;retryAt=0;message(t("Found: {found}. Remembered and counted: {length}. References searched: {pool} of {references}. {scopeNote}{timing} {mode}. Cards are confirmed after 2–4 checks. A card is removed after three checks show its place is empty.", {found, length: [...accepted.values()].flat().length, pool, references: result.references, scopeNote, timing, mode: schedule.mode}),schedule.mode);scanStats(found,[...accepted.values()].flat().length,elapsed);
    if(targets.length&&performance.now()>=artworkAfter)await searchArtwork(frame,image,targets);
  }catch(error){if(run!==session)return;reportError(stage,error);if(stage==='score')accepted.clear();if((stage==='server'||stage==='score')&&!error.permanent&&error.retryable!==false){failures++;const seconds=Math.min(10,2*failures);retryAt=performance.now()+seconds*1000;message(t("Temporary server connection problem. The score is saved. {retry}", {retry: $('recognition-auto').checked ? t('Retrying in {seconds} s.', {seconds}) : t('Choose Scan frame to retry.')}));}else{message(t("Card processing error (")+({game:t("game module"),capture:t("frame capture"),server:t("server response"),apply:t("matching"),score:t("score update"),display:t("card list")}[stage]||stage)+'): '+error.message+t(". Open Camera diagnostics → Latest error details."));$('recognition-auto').checked=false;}showRecognitionIssue(t("Check recognition"),$('recognition-status').textContent,'recognition');}finally{busy=false;}}
  $('recognition-once').onclick=scan;$('recognition-pause').onclick=()=>{session++;resumeAfterTracking=false;$('recognition-auto').checked=false;stable.clear();message(t("Automatic scoring paused."));};
  root.addEventListener('gwent-round-reset',event=>{
    session++;scanStats('—','—','—');clearRecognitionIssue('recognition');
    const startRound=event.detail?.startRound===true;
    resumeAfterTracking=startRound&&trackingBlocked;
    $('recognition-auto').checked=startRound&&!trackingBlocked;
    stable.clear();accepted.clear();memory.clear();clearedControls.clear();
    schedule.reset();failures=0;retryAt=0;artworkAfter=0;
    root.GwentTrackingMasks=null;root.GwentRecognitionBoxes=null;resultPanels.clear();$('recognition-results').replaceChildren();
    message(startRound?(trackingBlocked
      ?t("Recognition will start when the camera has a stable view of the board.")
      :t("Automatic recognition is on."))
      :t("Recognition is paused. Prepare the board for the next round."));
  });
})(globalThis);
