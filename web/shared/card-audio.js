(function(root){
'use strict';
const rules=typeof module!=='undefined'?require('../../game/rules'):root.GwentRules;
const EFFECTS={
  melee:'melee.wav',ranged:'ranged.wav',siege:'siege.wav',hero:'hero.wav',
  spy:'spy.wav',frost:'frost.wav',fog:'fog.wav',rain:'rain-effect.mp3',
  clear:'clear-weather.wav',horn:'horn.wav',decoy:'decoy.wav',scorch:'scorch.wav',
  cow:'cow.mp3',leader:'leader.wav',leaderPlace:'leader-place.wav',round:'round complete 2.wav'
};
const TRANSFORM_EFFECT='Sounds/berserker-transform.mp3';
const fallbackEffects=new Map([
  ...Object.entries(EFFECTS).map(([key,file])=>['Sounds/'+file,key]),[TRANSFORM_EFFECT,'transform']
]);
const cueNotes={
  melee:[[220,.13]],ranged:[[440,.12]],siege:[[131,.21]],hero:[[392,.12],[523,.2]],
  spy:[[330,.09],[247,.15]],frost:[[523,.12],[392,.16]],fog:[[294,.23]],
  rain:[[330,.08],[262,.08],[196,.16]],clear:[[330,.1],[494,.2]],horn:[[196,.11],[294,.25]],
  decoy:[[392,.08],[330,.11]],scorch:[[262,.1],[131,.26]],cow:[[165,.22],[147,.18]],
  leader:[[262,.13],[392,.24]],leaderPlace:[[294,.16]],round:[[262,.12],[330,.12],[523,.26]],
  transform:[[147,.11],[110,.22]]
};
function fallbackCue(file,context){
  const notes=cueNotes[fallbackEffects.get(file)];
  if(!notes)return null;
  const rate=context.sampleRate,gap=Math.round(rate*.025);
  const length=notes.reduce((sum,[,seconds])=>sum+Math.round(rate*seconds),gap*(notes.length-1));
  const buffer=context.createBuffer(1,length,rate),samples=buffer.getChannelData(0);
  let offset=0;
  for(const [frequency,seconds] of notes){
    const count=Math.round(rate*seconds);
    for(let i=0;i<count;i++){
      const time=i/rate,phase=2*Math.PI*frequency*time;
      const envelope=Math.min(1,time/.012)*Math.min(1,(count-1-i)/(rate*.045));
      samples[offset+i]=.22*envelope*(Math.sin(phase)+.2*Math.sin(phase*2));
    }
    offset+=count+gap;
  }
  return buffer;
}
function voiceCards(manifest,language){
  if(language==='off')return {};
  return (language==='en'?manifest.englishCards:manifest.cards)||{};
}
function filesFor(event,manifest,random=Math.random,language='ru'){
  if(event.kind==='berserker-transform')return [TRANSFORM_EFFECT];
  if(event.kind==='round')return ['Sounds/'+EFFECTS.round];
  const flags=[...(event.abilities||[]),event.ability];
  const effect=event.kind==='leader-place'?'leaderPlace':event.cardType==='leader'||event.type==='leader'?'leader':event.weather?.find(w=>EFFECTS[w])||(rules.isDecoy(event)?'decoy':rules.isCow(event)?'cow':flags.includes('scorch')?'scorch':flags.includes('horn')?'horn':flags.includes('spy')?'spy':event.hero?'hero':event.row);
  const files=EFFECTS[effect]?['Sounds/'+EFFECTS[effect]]:[];
  const entry=voiceCards(manifest,language)[event.cardId];
  const voices=entry?.files||[];
  if(voices.length)files.push(voices[Math.min(voices.length-1,Math.floor(random()*voices.length))]);
  return files;
}
// Coalesce refreshes and never let an older request replace an invalidated manifest.
class ManifestCache{
  constructor(fetcher,now=Date.now){this.fetcher=fetcher;this.now=now;this.version=0;this.loaded=-1;this.at=-Infinity;this.value=null;this.pending=null;}
  invalidate(){this.version++;this.at=-Infinity;}
  async get(){
    if(this.value&&this.loaded===this.version&&this.now()-this.at<5000)return this.value;
    if(!this.pending){const version=this.version;this.pending=Promise.resolve().then(this.fetcher).then(value=>{if(version===this.version){this.value=value;this.loaded=version;this.at=this.now();}}).finally(()=>{this.pending=null;});}
    await this.pending;
    return this.loaded===this.version?this.value:this.get();
  }
}
async function playSequence(files,{load,play,valid=()=>true,onError=()=>{}}){
  // Fetch/decode the voice while its effect is playing, but preserve play order.
  const pending=files.map(file=>Promise.resolve().then(()=>load(file)).then(buffer=>({buffer}),error=>({error})));
  for(let i=0;i<files.length;i++){
    if(!valid())break;
    const result=await pending[i];if(!valid())break;
    if(result.error){onError(result.error,files[i]);continue;}
    try{await play(result.buffer,files[i]);}catch(error){onError(error,files[i]);}
  }
}
function decodePcmWav(bytes,context){
  const view=new DataView(bytes),tag=offset=>String.fromCharCode(...new Uint8Array(bytes,offset,4));
  if(view.byteLength<44||tag(0)!=='RIFF'||tag(8)!=='WAVE')throw new Error(globalThis.GwentLocale?.serverError('Could not decode audio') ?? 'Could not decode audio');
  let format=null,data=null;
  for(let pos=12;pos+8<=view.byteLength;){const size=view.getUint32(pos+4,true),start=pos+8;if(start+size>view.byteLength)throw new Error(globalThis.GwentLocale?.serverError('Truncated WAV file') ?? 'Truncated WAV file');const id=tag(pos);if(id==='fmt '&&size>=16){let code=view.getUint16(start,true);if(code===65534&&size>=40)code=view.getUint16(start+24,true);format={code,channels:view.getUint16(start+2,true),rate:view.getUint32(start+4,true),align:view.getUint16(start+12,true),bits:view.getUint16(start+14,true)};}if(id==='data')data={start,size};pos=start+size+(size%2);}
  if(!format||!data||![1,3].includes(format.code)||format.channels<1||format.channels>8||format.rate<8000||format.rate>192000||!(format.code===1?[8,16,24,32]:[32]).includes(format.bits)||format.align!==format.channels*format.bits/8)throw new Error(globalThis.GwentLocale?.serverError('Unsupported WAV format. Use PCM WAV or MP3.') ?? 'Unsupported WAV format. Use PCM WAV or MP3.');
  const frames=Math.floor(data.size/format.align);if(!frames)throw new Error(globalThis.GwentLocale?.serverError('Empty WAV file') ?? 'Empty WAV file');const buffer=context.createBuffer(format.channels,frames,format.rate),size=format.bits/8;
  for(let channel=0;channel<format.channels;channel++){const output=buffer.getChannelData(channel);for(let i=0;i<frames;i++){const pos=data.start+i*format.align+channel*size;let value;if(format.code===3)value=view.getFloat32(pos,true);else if(size===1)value=(view.getUint8(pos)-128)/128;else if(size===2)value=view.getInt16(pos,true)/32768;else if(size===3){const n=view.getUint8(pos)|(view.getUint8(pos+1)<<8)|(view.getUint8(pos+2)<<16);value=((n<<8)>>8)/8388608;}else value=view.getInt32(pos,true)/2147483648;output[i]=Number.isFinite(value)?Math.max(-1,Math.min(1,value)):0;}}
  return buffer;
}
class Tracker{
  constructor(){this.gameId=null;this.seen=new Set();this.presence=new Map();this.board=null;}
  counts(state){
    // Camera instance IDs can change after a missed detection. Count actual
    // registry copies across the whole player's board, not their position/row.
    const counts=new Map(),instances=new Set(),suppressed=new Set(state.suppressedCamera||[]);
    for(const card of [...(state.cards||[]),...Object.values(state.cameraSlots||{}).flat()]){
      if(instances.has(card.id)||suppressed.has(card.id))continue;
      instances.add(card.id);
      const key=card.player+'|'+(card.registryId||card.id);
      counts.set(key,(counts.get(key)||0)+1);
    }
    return counts;
  }
  update(state,now=Date.now()){
    const events=state.soundEvents||[],counts=this.counts(state),board=state.round+'|'+(state.boardEpoch||0);
    if(this.gameId!==state.gameId){this.gameId=state.gameId;this.seen=new Set(events.map(e=>e.id));this.board=board;this.presence=new Map([...counts].map(([key,count])=>[key,{count}]));return [];}
    const fresh=events.filter(e=>!this.seen.has(e.id)&&now-e.at<15000&&e.at<=now+1000);
    this.seen=new Set([...this.seen,...events.map(e=>e.id)].slice(-256));
    if(this.board!==board){this.board=board;this.presence.clear();}
    const added=new Map();
    for(const key of new Set([...this.presence.keys(),...counts.keys()])){
      const current=counts.get(key)||0,held=this.presence.get(key)||{count:0};
      // Re-arm only after a lower count has remained observed for ten seconds.
      // A short drop/re-identification or moving between rows stays silent.
      if(held.missingSince!==undefined&&now-held.missingSince>=10000){held.count=held.lower;delete held.missingSince;delete held.lower;}
      if(current>held.count){added.set(key,current-held.count);held.count=current;}
      if(current<held.count){if(held.missingSince===undefined||held.lower!==current){held.missingSince=now;held.lower=current;}}
      else{delete held.missingSince;delete held.lower;}
      if(!held.count&&!current)this.presence.delete(key);else this.presence.set(key,held);
    }
    return fresh.filter(event=>{
      // Early audio is deduplicated by copy count on the server. It does not
      // reserve scoring presence or change the normal confirmed-card tracker.
      if(event.early)return true;
      if(event.source!=='camera'||(event.kind!=='leader-place'&&(event.kind!=='card'||event.cardType==='leader')))return true;
      const key=event.player+'|'+event.cardId,remaining=added.get(key)||0;
      if(!remaining)return false;
      added.set(key,remaining-1);return true;
    });
  }
}
const api={filesFor,Tracker,EFFECTS,effectFiles:[...fallbackEffects.keys()],ManifestCache,playSequence,decodePcmWav,fallbackCue};
if(typeof module!=='undefined')module.exports=api;
if(typeof document==='undefined'||document.documentElement?.dataset?.phoneRole==='camera')return;
const locale=root.GwentLocale,t=locale?.text||((ru)=>ru);
let manifest={cards:{}},ctx=null,gain=null,enabled=false,source=null,queue=[],busy=false,generation=0;
let finishPlaying=null,lastEvent='';
const buffers=new Map(),tracker=new Tracker(),buttons=[...document.querySelectorAll('[data-match-audio]')];
const statuses=[...document.querySelectorAll('#sound-status,[data-audio-status]')],volume=document.querySelector('#sound-volume');
const languageSelect=document.querySelector('#sound-language');
const prefs=root.GwentPreferences;
const audioKey='gwent-match-audio-'+(document.body?.dataset.page||'game');
function audioPreference(){
  try{
    const saved=root.localStorage.getItem(audioKey);
    if(saved==='true'||saved==='false')return saved==='true';
    // Seed a page once from beta.29's shared setting, then keep it independent.
    const shared=root.localStorage.getItem('gwent-match-audio');
    if(shared==='true'||shared==='false'){
      root.localStorage.setItem(audioKey,shared);return shared==='true';
    }
  }catch{}
  try{const saved=root.sessionStorage.getItem(audioKey);if(saved==='true'||saved==='false')return saved==='true';}catch{}
  return true;
}
let resumeRequested=audioPreference(),activation=0;
function rememberAudio(value){
  resumeRequested=value;
  try{root.localStorage.setItem(audioKey,String(value));}catch{}
  try{root.sessionStorage.setItem(audioKey,String(value));}catch{}
}
const voiceLanguage=()=>{
  const selected=languageSelect?.value||prefs?.get('voice-language');
  if(['ru','en','off'].includes(selected))return selected;
  return document.documentElement?.lang?.startsWith('en')?'en':'ru';
};
if(languageSelect)languageSelect.onchange=()=>{void loadVoices(true);};
const describe=(text,show=false)=>{
  for(const status of statuses){
    status.textContent=text;
    status.hidden=!!buttons.length&&!show;
  }
};
const voiceCache=new ManifestCache(async()=>{const controller=typeof AbortController==='function'?new AbortController():null,timer=controller?setTimeout(()=>controller.abort(),8000):null;try{const response=await fetch('/data/card-sounds.json',{cache:'no-store',...(controller?{signal:controller.signal}:{})});if(!response.ok)throw new Error(t('Не удалось обновить список реплик','Could not refresh card voices'));return await response.json();}finally{if(timer!==null)clearTimeout(timer);}});
function stop(){generation++;queue=[];if(source){try{source.stop();}catch{}source=null;}finishPlaying?.();}
function setVolume(){if(gain)gain.gain.value=Number(volume?.value??prefs?.get('sound-volume')??65)/100;}
function renderToggle(){
  for(const button of buttons){
    button.textContent=resumeRequested?t('Выключить звук','Disable audio'):t('Включить звук','Enable audio');
    button.setAttribute('aria-label',button.textContent);
    button.title=button.textContent;
    button.setAttribute('aria-pressed',String(resumeRequested));
  }
}
async function unlock(){
  const Audio=root.AudioContext||root.webkitAudioContext;
  if(!Audio)throw new Error(t('Этот браузер не поддерживает игровые звуки.','This browser does not support game audio.'));
  ctx||=new Audio();
  if(!gain){gain=ctx.createGain();gain.connect(ctx.destination);}
  setVolume();
  // Unlock on the actual button gesture; subsequent camera events need no tap.
  const resume=ctx.resume();
  const silence=ctx.createBufferSource();silence.buffer=ctx.createBuffer(1,1,ctx.sampleRate);silence.connect(gain);silence.start();
  let timer;
  try{
    await Promise.race([resume,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(t('Нажмите значок динамика ещё раз','Tap the speaker icon again'))),1500);})]);
  }finally{clearTimeout(timer);}
  if(ctx.state!=='running')throw new Error(t('Нажмите значок динамика ещё раз','Tap the speaker icon again'));
}
async function bufferFor(file){
  if(buffers.has(file))return buffers.get(file);
  const pending=(async()=>{
    const controller=typeof AbortController==='function'?new AbortController():null,timer=controller?setTimeout(()=>controller.abort(),12000):null;
    try{
      const response=await fetch('/'+file.split('/').map(encodeURIComponent).join('/'),{...(controller?{signal:controller.signal}:{})});
      const cue=response.status===404?fallbackCue(file,ctx):null;
      if(cue)return cue;
      if(!response.ok)throw new Error(t('Звук недоступен: HTTP ','Audio unavailable: HTTP ')+response.status);
      const bytes=await response.arrayBuffer();
      try{return await ctx.decodeAudioData(bytes.slice(0));}catch(error){if(/\.wav$/i.test(file))return decodePcmWav(bytes,ctx);throw error;}
    }finally{if(timer!==null)clearTimeout(timer);}
  })();
  buffers.set(file,pending);
  if(buffers.size>24)buffers.delete(buffers.keys().next().value);
  try{return await pending;}catch(e){buffers.delete(file);throw e;}
}
async function drain(){
  if(busy)return;busy=true;
  try{while(queue.length){
    const job=queue.shift(),token=generation;
    const valid=()=>token===generation&&(enabled||job.preview);
    if(!valid()||Date.now()-job.at>15000)continue;
    // Resolve voices here, not at enqueue time: an editor save may have just completed.
    voiceCache.invalidate();
    await loadVoices();
    if(!valid())continue;
    const files=filesFor(job.event,manifest,Math.random,voiceLanguage());
    await playSequence(files,{load:bufferFor,valid,onError:(error,file)=>describe(t('Не удалось проиграть ','Could not play ')+file.split('/').at(-1)+': '+error.message),play:async buffer=>{
        if(ctx.state!=='running'){
          let timer;
          try{await Promise.race([ctx.resume(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(t('Аудиоустройство не отвечает','The audio device is not responding'))),1500);})]);}catch{}finally{clearTimeout(timer);}
          if(!valid())return;
          if(ctx.state!=='running'){enabled=false;stop();renderToggle();describe(t('Браузер приостановил звук. Нажмите кнопку звука.','The browser paused audio. Tap the audio button.'),true);return;}
        }
        await new Promise((resolve,reject)=>{
          const playing=ctx.createBufferSource();source=playing;playing.buffer=buffer;playing.connect(gain);
          let timer;
          const finish=()=>{clearTimeout(timer);if(source===playing)source=null;if(finishPlaying===finish)finishPlaying=null;resolve();};
          finishPlaying=finish;playing.onended=finish;
          // Chrome can lose onended after suspending/restarting an audio device.
          // Neither that event nor a test preview may permanently lock the queue.
          timer=setTimeout(()=>{try{playing.stop();}catch{}finish();},Math.max(2000,(Number(buffer.duration)||30)*1000+2000));
          try{playing.start();}catch(error){finish();reject(error);}
        });
    }});
  }}catch(error){describe(t('Ошибка игровых звуков: ','Game audio error: ')+error.message);}finally{busy=false;if(queue.length)void drain();}
}
function enqueue(events,preview=false){
  if(!enabled&&!preview)return;
  // Finish the current effect + voice as one sequence, then play round end.
  // Discard only waiting card jobs; round end must not cut a voice off mid-card.
  for(const event of events){if(event.kind==='round')queue=[];queue.push({at:Date.now(),event,preview});}
  queue=queue.slice(-5);void drain();
}
async function preview(card){try{await unlock();stop();enqueue([{...card,cardId:card.registryId||card.id,kind:'card',weather:root.GwentRules?.weatherFor(card)||[]}],true);describe(t('Проверка: ','Testing: ')+(locale?locale.cardName(card):card.name));}catch(e){describe(e.message,true);}}
function observeState(state){
  try{const previous=tracker.gameId,events=tracker.update(state);if(previous!==tracker.gameId)stop();if(events.length){const event=events.at(-1);lastEvent=(locale?locale.cardName(event):event.name)||event.kind;describe(t('Событие: ','Event: ')+lastEvent+' · '+(enabled?t('воспроизведение','playing'):t('звуки выключены','audio off')));}enqueue(events);}
  catch(error){describe(t('Ошибка получения игровых звуков: ','Could not read game audio events: ')+error.message);}
}
root.GwentAudio={preview,observeState,hasVoice:id=>!!voiceCards(manifest,voiceLanguage())[id]?.files?.length};
renderToggle();
async function resumeAudio(){
  if(!resumeRequested)return;
  const token=++activation;
  try{await unlock();if(token!==activation||!resumeRequested)return;enabled=true;renderToggle();describe(t('Звук включён','Audio on'));}
  catch(e){if(token!==activation)return;enabled=false;renderToggle();describe(t('Коснитесь страницы, чтобы возобновить звук. ','Tap the page to resume audio. ')+e.message,true);}
}
async function toggleAudio(){
  if(resumeRequested){activation++;enabled=false;rememberAudio(false);stop();renderToggle();describe(t('Звук выключен','Audio off'));return;}
  rememberAudio(true);renderToggle();await resumeAudio();
}
for(const button of buttons)button.onclick=toggleAudio;
if(volume)volume.oninput=setVolume;
const testButton=document.querySelector('#sound-test');
if(testButton)testButton.onclick=()=>preview({id:'geralt-of-rivia-neutral',name:'Geralt of Rivia',hero:true});
root.addEventListener('gwent-game-state',e=>observeState(e.detail));
function restoreAudio(){
  const wanted=audioPreference();setVolume();
  if(!wanted){activation++;enabled=false;stop();}
  resumeRequested=wanted;renderToggle();if(wanted&&!enabled)void resumeAudio();
}
root.addEventListener('pageshow',restoreAudio);
root.addEventListener('pagehide',()=>{activation++;enabled=false;stop();});
root.addEventListener('storage',event=>{if(event.key==='gwent-sound-volume')setVolume();if(event.key===audioKey||event.key===null)restoreAudio();});
for(const event of ['pointerdown','keydown'])document.addEventListener(event,e=>{
  if(resumeRequested&&!enabled&&!e.target?.closest?.('[data-match-audio]'))void resumeAudio();
},{capture:true});
void resumeAudio();
async function loadVoices(report=false){
  try{
    manifest=await voiceCache.get();
    if(report){
      const count=Object.values(voiceCards(manifest,voiceLanguage())).filter(entry=>entry.files?.length).length;
      describe(voiceLanguage()==='off'?t('Реплики выключены','Voices off'):t(`Реплики для ${count} карт`,`Voice lines for ${count} cards`));
    }
  }catch{if(report)describe(t('Не удалось обновить реплики','Could not refresh voices'));}
}
root.addEventListener('gwent-registry-updated',()=>{voiceCache.invalidate();buffers.clear();void loadVoices(!!languageSelect);});root.addEventListener('focus',()=>{voiceCache.invalidate();void loadVoices();});document.addEventListener('visibilitychange',()=>{if(!document.hidden){voiceCache.invalidate();void loadVoices();}});void loadVoices(!!languageSelect);
})(globalThis);
