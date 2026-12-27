(function(root,factory){const api=factory(root.GwentRules||(typeof require!=='undefined'?require('./rules'):null),typeof module!=='undefined'?require('../data/recognition-registry.json'):(root.GwentFullCatalog||root.GwentCatalog||[]));root.GwentModel=api;if(typeof module!=='undefined')module.exports=api;})(globalThis,function(GwentRules,sourceCatalog){
'use strict';
function gameError(message){
  return new Error(globalThis.GwentLocale?.serverError?.(message) ?? message);
}
const ids=typeof module!=='undefined'?require('./card-ids'):globalThis.GwentCardIds;
const aliases={'mysterious-elf-neutral':{name:'Аваллак’х (Таинственный эльф)'},'black-infantry-archer-nilfgaard':{name:'Лучник Чёрной Пехоты (Лучник Бурой Хоругви)'},'cow-neutral':{name:'Приманка (Корова)',row:'melee'},'bovine-defense-force-neutral':{name:'Приманенный бес (Скотские Вооруженные Силы)'}};
const BOVINE_ID='bovine-defense-force-neutral';
const HEMDALL_ID='hemdall-skellige';
const retailSummon=card=>card.registryId==='retail-2025-cow'?BOVINE_ID:card.registryId==='retail-2025-kambi'?HEMDALL_ID:null;
const prepare=cards=>ids.migrate(cards).map(c=>({...c,...(c._edited?{}:aliases[c.id])}));let catalog=prepare(sourceCatalog);const sides=['top','bottom'];
const ROWS={melee:{name:'Рукопашный ряд',weather:'frost'},ranged:{name:'Дальнобойный ряд',weather:'fog'},siege:{name:'Осадный ряд',weather:'rain'}};
const clone=x=>JSON.parse(JSON.stringify(x));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,12);
const blank=()=>({gameId:uid(),round:1,phase:'playing',startingPlayer:null,players:{top:{name:'Верхний игрок',rounds:0,leader:'',deck:10,discard:0,lives:2,passed:false},bottom:{name:'Нижний игрок',rounds:0,leader:'',deck:10,discard:0,lives:2,passed:false}},cards:[],graveyard:{top:[],bottom:[]},graveyardComplete:true,weather:[],horns:{top:{melee:false,ranged:false,siege:false},bottom:{melee:false,ranged:false,siege:false}},cameraSlots:{},registry:[],decks:{top:{},bottom:{}},abilityLog:[],leaderHorns:{},roundHistory:[]});
function normalize(value){const state={...blank(),...ids.migrate(clone(value||{}))};for(const p of sides){state.players[p]={...blank().players[p],...state.players?.[p]};state.players[p].name=String(state.players[p].name||p).slice(0,60);state.players[p].lives=Math.max(0,Math.min(2,Number(state.players[p].lives)??2));state.horns[p]||=blank().horns[p];state.decks[p]||={};}for(const key of ['cards','weather','registry','abilityLog','roundHistory'])if(!Array.isArray(state[key]))throw gameError('Invalid state: '+key);if(state.cards.length>200||state.abilityLog.length>200||state.registry.length>500)throw gameError('State too large');state.cameraSlots||={};for(const card of [...state.cards,...Object.values(state.cameraSlots).flat()])delete card.decoyCovered;state.leaderHorns||={};if(!value?.graveyard)state.graveyardComplete=false;return state;}
function create(initial){let state=normalize(initial),pending=[];const render=()=>{};const allCards=()=>state.matchCatalog||catalog;
  if(!initial?.graveyard){state.graveyard={top:[],bottom:[]};state.graveyardComplete=false;}
  for(const p of sides)if(!Array.isArray(state.graveyard[p])||state.graveyard[p].length>200)throw gameError('Invalid discard pile');
  const unit=c=>c.type==='unit'||(!c.type&&!!ROWS[c.row]&&!/чучело|казнь/i.test(c.name));
  const ordinary=c=>unit(c)&&!GwentRules.isHero(c);
  function discard(card){if(!unit(card)||!sides.includes(card.player)||isAvenger(card))return;const pile=state.graveyard[card.player];if(!pile.some(c=>c.id===card.id))pile.push({...clone(card),discardedRound:state.round});if(pile.length>200){pile.shift();state.graveyardComplete=false;}}
  function samePrint(a,b){const ids=[a.registryId,a.formRegistryId].filter(Boolean),other=[b.registryId,b.formRegistryId].filter(Boolean);return ids.length&&other.length?ids.some(id=>other.includes(id)):!ids.length&&!other.length&&a.name===b.name&&a.power===b.power;}
  function trackDiscard(before,allowSummon){
    const remaining=[...state.cards],removed=[];
    for(const c of before){const i=remaining.findIndex(n=>n.id===c.id);if(i>=0)remaining.splice(i,1);else removed.push(c);}
    const departures=[];
    for(const c of removed){const i=remaining.findIndex(n=>n.player===c.player&&samePrint(n,c));if(i>=0)remaining.splice(i,1);else departures.push(c);}
    // The camera can confirm the replacement before it confirms the discard.
    const savedEarly=state.earlySummons||state.earlyBovines;
    const earlySummons=new Set(Array.isArray(savedEarly)?savedEarly:[]);
    for(const p of sides){
      const countDecoys=cards=>cards.filter(c=>c.player===p&&/чучело/i.test(c.name)).length;
      let decoys=Math.max(0,countDecoys(state.cards)-countDecoys(before));
      const placedSummons=state.cards.filter(card=>card.player===p&&[BOVINE_ID,HEMDALL_ID].includes(card.registryId)&&
        (earlySummons.has(card.id)||remaining.includes(card)));
      for(const card of departures.filter(c=>c.player===p)){
        if(ordinary(card)&&decoys>0){decoys--;continue;}
        discard(card);
        const targetId=retailSummon(card);
        if(allowSummon&&targetId){
          const index=placedSummons.findIndex(placed=>placed.registryId===targetId);
          if(index>=0)earlySummons.delete(placedSummons.splice(index,1)[0].id);
          else summonFromDiscard(p,targetId);
        }
      }
      for(const placed of placedSummons){
        if(state.cards.some(card=>card.player===p&&retailSummon(card)===placed.registryId))earlySummons.add(placed.id);
        else earlySummons.delete(placed.id);
      }
    }
    if(earlySummons.size||savedEarly)state.earlySummons=state.cards.filter(card=>earlySummons.has(card.id)).map(card=>card.id);
    delete state.earlyBovines;
    for(const c of remaining.filter(unit)){const pile=state.graveyard[c.player];const i=pile.findIndex(old=>samePrint(old,c));if(i>=0)pile.splice(i,1);}
  }
  function randomUnits(cards,count){const pool=[...cards],chosen=[];while(pool.length&&chosen.length<count)chosen.push(pool.splice(Math.floor(Math.random()*pool.length),1)[0]);return chosen;}
  function selectionText(cards){return cards.map(c=>c.name+' — '+c.power+' силы, '+ROWS[c.row]?.name.toLowerCase()).join('; ');}
  // Placement belongs to the match, not the camera slot's lifetime or round.
  // Seed older saves before their first update so existing leaders stay silent.
  if(!state.leaderPlacements){state.leaderPlacements={};for(const card of [...Object.values(state.cameraSlots).flat(),...(state.soundEvents||[]).filter(e=>e.kind==='leader-place')])if(card.type==='leader'||card.kind==='leader-place')state.leaderPlacements[card.player]=true;}
  function cameraSpecials(){return Object.values(state.cameraSlots).flat();}
  function activeWeather(){const physical=cameraSpecials().filter(c=>!(state.ignoredWeather||[]).includes(c.id)).flatMap(c=>GwentRules.weatherFor(c));return physical.includes('clear')?[]:[...new Set([...state.weather,...physical])];}
  function clearWeatherEffect(){state.weather=[];state.ignoredWeather=cameraSpecials().filter(c=>c.type==='weather').map(c=>c.id);}
  function leaderFor(player){const name=state.players[player].leader;if(!name)return undefined;const card=allCards().find(c=>c.type==='leader'&&c.name===name);return card?.faction==='Специальные'&&card.id?.startsWith('francesca-findabair-')?{...card,faction:'Скоя’таэли'}:card;}
  function leaderEnabled(player){
    const other=player==='top'?'bottom':'top';
    const effect=GwentRules.leaderEffect(leaderFor(other));
    return !effect.cancel||!(effect.passive||state.players[other].leaderUsed);
  }
  function activeLeaderEffect(player){
    const effect=GwentRules.leaderEffect(leaderFor(player));
    return (effect.passive||state.players[player].leaderUsed)&&leaderEnabled(player)?effect:{};
  }
  function hasPlayedOpeningTurn(){
    return state.firstTurnStarted||state.cards.length>0||state.weather.length>0||
      cameraSpecials().some(card=>card.type!=='leader')||
      sides.some(p=>state.players[p].passed||state.players[p].leaderUsed||Object.values(state.horns[p]).some(Boolean))||
      (state.soundEvents||[]).some(event=>event.kind==='card'&&!event.early);
  }
  function syncOpeningDrawHints(){
    const leaders=sides.map(leaderFor);
    for(const [index,player] of sides.entries()){
      const existing=state.abilityLog.find(hint=>hint.message==='leader-opening-draw'&&hint.player===player);
      const leader=leaders[index];
      const enabled=leaders.every(Boolean)&&activeLeaderEffect(player).openingDraw;
      if(enabled&&!existing){
        note(leader.name+': возьмите одну дополнительную карту из своей колоды в начале партии.',null,
          {player,...hintSource(leader),message:'leader-opening-draw'});
      }else if(!enabled&&existing){
        state.abilityLog=state.abilityLog.filter(hint=>hint!==existing);
      }
    }
  }
  function optionsFor(card){
    const {player,row}=card;
    const slot=`${player}-${row}-horn`,specials=cameraSpecials();
    const leader=activeLeaderEffect(player);
    return {
      weathered:activeWeather().includes(ROWS[row]?.weather),
      horn:state.horns[player]?.[row]||(state.leaderHorns?.[player]?.[row]&&leaderEnabled(player))||specials.some(c=>c.zoneId===slot&&GwentRules.has(c,'horn')),
      mardroeme:specials.some(c=>c.zoneId===slot&&GwentRules.has(c,'mardroeme')),
      halfWeather:leader.halfWeather,
      doubleSpies:!!(leader.doubleSpies||activeLeaderEffect(player==='top'?'bottom':'top').doubleSpies)
    };
  }
  function effectFor(card, row, cards) {return GwentRules.scoreCard(card,cards,optionsFor(card));}
  function rowCards(player,row) { return state.cards.filter(c => c.player===player && c.row===row); }
  const isRetailCow=card=>card.registryId==='retail-2025-cow';
  const isCow=card=>!isRetailCow(card)&&!card.cowFiend&&(card.registryId==='cow-neutral'||/корова/i.test(card.name));
  const isAvenger=card=>isCow(card)||(!card.avengerForm&&card.registryId==='kambi-skellige');
  function turnCow(card){
    const kambi=card.registryId==='kambi-skellige',targetId=kambi?'hemdall-skellige':'bovine-defense-force-neutral';
    const fiend=allCards().find(c=>c.id===targetId);
    if(!fiend||!isAvenger(card))return card;
    const turned={...card,...fiend,id:card.id,registryId:card.registryId||'cow-neutral',formRegistryId:targetId,player:card.player,row:'melee',zoneId:card.zoneId,source:card.source,cowFiend:!kambi,avengerForm:true};
    if(state.cards.some(c=>c.id===card.id))state.cards=state.cards.map(c=>c.id===card.id?turned:c);
    else state.cards.push({...turned,source:'virtual',zoneId:undefined});
    for(const zone of Object.keys(state.cameraSlots))state.cameraSlots[zone]=state.cameraSlots[zone].map(c=>c.id===card.id?turned:c);
    sound('card',{...turned,registryId:fiend.id,source:'effect'});
    note(kambi?'Камби призывает Хеймдалля (11). Физическую карту Камби можно оставить на мате.':'Корова превращается в Приманенного беса (8). Физическую карту коровы можно оставить на мате.',null,{player:card.player,message:kambi?'kambi-transform':'cow-transform'});
    return turned;
  }
  function summonFromDiscard(player,targetId){
    const hemdall=targetId===HEMDALL_ID;
    if(hemdall&&state.cards.some(card=>card.player===player&&(card.registryId===targetId||card.formRegistryId===targetId)))return;
    const definition=allCards().find(card=>card.id===targetId);
    if(!definition)return;
    const summoned={...definition,id:uid(),registryId:targetId,player,row:'melee',source:'virtual'};
    state.cards.push(summoned);
    sound('card',{...summoned,source:'effect'});
    note(hemdall?'Отправьте Камби в отбой и выложите Хеймдалля (11) из резервной колоды в рукопашный ряд.':
      'Отправьте Корову в отбой и выложите Приманенного беса (8) из резервной колоды в рукопашный ряд.',
      null,{player,message:hemdall?'retail-kambi-summon':'retail-cow-summon'});
  }
  function transformBerserkers(){
    const changed=[];
    for(const card of [...state.cards]){
      if(!GwentRules.has(card,'berserker')||card.formRegistryId)continue;
      if(!card.transformed&&!optionsFor(card).mardroeme&&!rowCards(card.player,card.row).some(c=>GwentRules.has(c,'mardroeme')))continue;
      const young=/молод/i.test(card.name),targetId=young?'transformed-young-vildkaarl-skellige':'transformed-vildkaarl-skellige',definition=allCards().find(c=>c.id===targetId);
      if(!definition)continue;
      const turned={...card,...definition,id:card.id,registryId:card.registryId||card.id,formRegistryId:targetId,player:card.player,row:card.row,zoneId:card.zoneId,source:card.source,transformed:true};
      state.cards=state.cards.map(c=>c.id===card.id?turned:c);
      for(const zone of Object.keys(state.cameraSlots))state.cameraSlots[zone]=state.cameraSlots[zone].map(c=>c.id===card.id?turned:c);
      if(!card.transformed)changed.push(turned);
    }
    if(changed.length){sound('berserker-transform',{name:'Превращение берсерков',source:'effect'});note('Берсерки превратились: '+changed.map(c=>c.name+' ('+c.power+')').join(', ')+'. Физические карты можно оставить на мате.',null,{message:'berserker-transform',selection:changed.map(hintCard)});}
  }
  function archiveBear(card){
    if(!card.transformed||!['transformed-vildkaarl-skellige','transformed-young-vildkaarl-skellige'].includes(card.formRegistryId)||(state.archivedBears||[]).includes(card.id))return;
    state.archivedBears=[...(state.archivedBears||[]),card.id].slice(-200);
    state.bearReserves=[...(state.bearReserves||[]),card].slice(-200);
  }
  function restoreBear(definition,player){
    const index=(state.bearReserves||[]).findIndex(c=>c.player===player&&c.registryId===definition.id);
    if(index<0){const saved=state.graveyard[player].find(c=>c.formRegistryId&&(c.registryId===definition.id||c.formRegistryId===definition.id));return saved?{...saved,id:definition.id}:definition;}
    return {...state.bearReserves.splice(index,1)[0],id:definition.id};
  }

function hintCard(card){return {id:card.id,name:card.name,player:card.player,row:card.row,power:card.power,cardId:card.formRegistryId||card.registryId,_editedName:card._editedName??card._edited};}
function hintSource(card){
  return {sourceName:card.name,sourceCardId:card.registryId||card.id,
    sourceEditedName:card._editedName??card._edited,sourceEditedDescription:card._editedDescription??card._edited};
}
function note(text,targets=null,extra={}){const targetInfo=(targets||[]).map(id=>state.cards.find(c=>c.id===id)).filter(Boolean).map(c=>({...hintCard(c),power:effectFor(c,c.row,rowCards(c.player,c.row))}));state.abilityLog.push({id:uid(),createdAt:Date.now(),text,targets,targetInfo,round:state.round,done:false,...extra});if(state.abilityLog.length>100)state.abilityLog.shift();}
function sound(kind,card={}){state.soundEvents||=[];state.soundEvents.push({id:uid(),at:Date.now(),kind,cardId:card.registryId||catalog.find(c=>c.name===card.name)?.id||card.id,name:card.name,player:card.player,source:card.source,early:!!card.early,cardType:card.type,row:card.row,hero:GwentRules.isHero(card),abilities:[...new Set([...(card.abilities||[]),card.ability].filter(Boolean))],weather:card.weather||GwentRules.weatherFor(card)});state.soundEvents=state.soundEvents.slice(-64);}
function audioKey(card){return card.player+'|'+(card.registryId||card.id);}
function observeAudio(zones){
 const board=state.round+'|'+(state.boardEpoch||0),now=Date.now();
 if(state.cameraSounds?.board!==board)state.cameraSounds={board,entries:{}};
 const visible=new Map(),actual=new Map(),definitions=new Map(),instances=new Set();
 for(const card of [...state.cards,...Object.values(state.cameraSlots).flat()]){if(instances.has(card.id)||((state.suppressedCamera||[]).includes(card.id)&&!retailSummon(card)))continue;instances.add(card.id);const key=audioKey(card);actual.set(key,(actual.get(key)||0)+1);}
 for(const zone of zones){if(!/^(top|bottom)-(melee|ranged|siege)(-horn)?$|^(top|bottom)-(weather|leader)$/.test(zone.zoneId)||!Array.isArray(zone.entries)||zone.entries.length>12)throw gameError('Invalid audio observations');
  for(const item of zone.entries){const definition=allCards().find(c=>c.id===item.cardId);if(!definition||definition.type==='leader-back')continue;const card={...definition,registryId:definition.id,player:zone.zoneId.split('-')[0],row:zone.zoneId.split('-')[1],source:'camera',early:true},key=audioKey(card);visible.set(key,(visible.get(key)||0)+1);definitions.set(key,card);}
 }
 for(const key of new Set([...Object.keys(state.cameraSounds.entries),...visible.keys()])){
  const current=Math.max(visible.get(key)||0,actual.get(key)||0),entry=state.cameraSounds.entries[key]||{count:actual.get(key)||0,credits:0};
  if(entry.since!==undefined&&now-entry.since>=10000){entry.credits=Math.max(0,entry.credits-(entry.count-entry.lower));entry.count=entry.lower;delete entry.since;delete entry.lower;}
  entry.count=Math.max(entry.count,actual.get(key)||0);
  if(current<entry.count){if(entry.since===undefined||entry.lower!==current){entry.since=now;entry.lower=current;}}else{delete entry.since;delete entry.lower;}
  if(current>entry.count){const card=definitions.get(key);for(let i=entry.count;card&&i<current;i++){if(card.type==='leader'){if(!state.leaderPlacements[card.player]){state.leaderPlacements[card.player]=true;sound('leader-place',card);}}else{sound('card',card);entry.credits++;}}entry.count=current;}
  if(entry.count)state.cameraSounds.entries[key]=entry;else delete state.cameraSounds.entries[key];
 }
}
function arrival(card){
 if(card.type==='leader'){
  if(!state.leaderPlacements[card.player]){
   state.leaderPlacements[card.player]=true;
   sound('leader-place',card);
  }
  return;
 }
 const reservation=card.source==='camera'&&state.cameraSounds?.board===state.round+'|'+(state.boardEpoch||0)?state.cameraSounds.entries[audioKey(card)]:null;
 if(reservation?.credits>0)reservation.credits--;else sound('card',card);
 const flags=[...new Set([...(card.abilities||[]),card.ability].filter(Boolean))],name=card.name,player=flags.includes('spy')?(card.player==='top'?'bottom':'top'):card.player,extra={player,sourceId:card.id,...hintSource(card),ability:flags.find(a=>['scorch','spy','medic','muster'].includes(a))||'info'};
 if(flags.includes('scorch')){const rowAttack=card.type==='unit'&&/рукопаш|дальнобойн|осадн/i.test(card.description||''),opponent=card.player==='top'?'bottom':'top',row=rowAttack?(/осадн/i.test(card.description)?'siege':/дальнобойн/i.test(card.description)?'ranged':'melee'):null,targets=GwentRules.scorchTargets(state.cards,optionsFor,rowAttack?opponent:null,row);note(name+': '+(targets.length?'уберите перечисленные карты с поля.':'подходящих целей для казни нет.'),targets,{...extra,shared:true});}
 else if(flags.includes('spy'))note(name+': возьмите 2 карты из своей колоды. Сила шпиона засчитывается противнику.',null,extra);
 else if(flags.includes('medic')){
  const random=sides.some(p=>activeLeaderEffect(p).randomMedic);
  note(name+(random?': выберите случайный обычный отряд из своего отбоя, верните его на поле и выполните его способность.':': верните один обычный отряд (не героя) из своего отбоя на поле. Выполните его способность.'),null,random?{...extra,message:'medic-random'}:extra);
 }
 else if(flags.includes('muster')||/чучело/i.test(name))note(name+': '+(card.description||'Выполните действие физическими картами.'),null,{...extra,message:flags.includes('muster')?'muster':'decoy'});
 else if(['retail-2025-geralt','retail-2025-ciri','kambi-skellige'].includes(card.registryId)&&card.description)note(card.description,null,extra);
 if(GwentRules.weatherFor(card).includes('clear')){clearWeatherEffect();note(name+': уберите погодные карты с мата; ясное небо отправьте в отбой.',null,{player:card.player,...hintSource(card),shared:true,message:'clear-weather'});}
}
  function applyCamera(zoneId,entries,deferRender=false){
    if(!/^(top|bottom)-(melee|ranged|siege)(-horn)?$|^(top|bottom)-(weather|leader)$/.test(zoneId))return;
    const player=zoneId.startsWith('top-')?'top':'bottom',row=zoneId.split('-')[1],old=state.cameraSlots[zoneId]||[],available=[...old],virtualUsed=new Set();
    const next=entries.map(entry=>{const definition=allCards().find(c=>c.id===entry.cardId);if(!definition)return null;const index=available.findIndex(c=>c.registryId===entry.cardId||c.formRegistryId===entry.cardId),previous=index>=0?available.splice(index,1)[0]:state.cards.find(c=>c.source==='virtual'&&c.player===player&&!virtualUsed.has(c.id)&&(c.formRegistryId===entry.cardId||c.registryId===entry.cardId));if(previous?.source==='virtual')virtualUsed.add(previous.id);return {...(previous?.formRegistryId||previous?.cowFiend?previous:previous?definition:restoreBear(definition,player)),id:previous?.id||uid(),registryId:previous?.formRegistryId?previous.registryId:definition.id,player,row,zoneId,source:'camera',...(previous?{transformed:previous.transformed||false}:{})};}).filter(Boolean);
    state.cards=state.cards.filter(c=>!virtualUsed.has(c.id));
    const removed=old.filter(c=>!next.some(n=>n.id===c.id));state.suppressedCamera=(state.suppressedCamera||[]).filter(id=>!removed.some(c=>c.id===id));state.cameraSlots[zoneId]=next;for(const card of removed)archiveBear(card);
    // A detected physical horn owns this slot; a stale manual flag must not
    // keep doubling its row after the camera confirms removal.
    if(zoneId.endsWith('-horn'))state.horns[player][row]=false;
    if(/-(melee|ranged|siege)$/.test(zoneId)){state.cards=state.cards.filter(c=>!(c.source==='camera'&&c.zoneId===zoneId));state.cards.push(...next.filter(c=>c.type==='unit'||/чучело/i.test(c.name)).filter(c=>!(state.suppressedCamera||[]).includes(c.id)));}
    if(row==='leader'&&next[0])state.players[player].leader=next[0].name;
    for(const card of next)if(!old.some(c=>c.id===card.id)&&!virtualUsed.has(card.id))pending.push(card);
    for(const card of removed)if(isAvenger(card)){
      const targetId=card.registryId==='kambi-skellige'?'hemdall-skellige':'bovine-defense-force-neutral';
      if(!state.cards.some(c=>c.player===card.player&&(c.registryId===targetId||c.formRegistryId===targetId)))turnCow(card);
    }

    if(!deferRender)render();
  }
  function applyCameraBatch(updates){for(const update of updates)if(!update.leaderBack)applyCamera(update.zoneId,update.entries,true);while(pending.length)arrival(pending.shift());transformBerserkers();for(const update of updates)if(update.leaderBack&&/^(top|bottom)-leader$/.test(update.zoneId))observeLeaderBack(update.zoneId.split('-')[0],update.leaderBack,true);}
  function activateLeader(player,deferRender=false){
    const card=leaderFor(player);
    if(!card){note('Сначала выберите полное название лидера в поле «Лидер».',null,{message:'leader-select'});return false;}
    const {kind,row,weather,discard,passive}=GwentRules.leaderEffect(card);
    if(passive)return false;
    const hint=hintSource(card);
    if(!leaderEnabled(player)){note(card.name+': способность отменена вражеским лидером.',null,{...hint,message:'leader-cancelled'});return false;}
    if(state.players[player].leaderUsed){note('Способность этого лидера уже использована.',null,{message:'leader-used'});return false;}
    state.players[player].leaderUsed=true;
    sound('card',card);
    if(discard==='shuffle'){state.graveyard={top:[],bottom:[]};state.graveyardComplete=true;}
    else if(discard==='unknown')state.graveyardComplete=false;
    switch(kind){
      case 'clear-weather':
        clearWeatherEffect();
        note(card.name+': уберите все карты погоды с поля.',null,{...hint,message:'leader-weather-clear'});
        break;
      case 'horn':
        state.leaderHorns[player]||={};
        state.leaderHorns[player][row]=true;
        note(card.name+': эффект рога включён в '+ROWS[row].name+'.',null,{...hint,message:'leader-horn',row});
        break;
      case 'scorch': {
        const targets=GwentRules.scorchTargets(state.cards,optionsFor,player==='top'?'bottom':'top',row);
        note(card.name+': '+(targets.length?'уберите самые сильные карты отмеченного ряда.':'подходящих целей нет.'),targets,{...hint,ability:'scorch'});
        break;
      }
      case 'weather':
        state.weather=[...new Set([...state.weather,weather])];
        note(card.name+': выложите соответствующую карту погоды.',null,{...hint,message:'leader-weather'});
        break;
      default:
        note(card.name+': '+(card.description||''),null,hint);
    }
    if(!deferRender)render();
    return true;
  }
  function observeLeaderBack(player,faction,deferRender=false){if(!['top','bottom'].includes(player))return false;const card=leaderFor(player);if(!card||card.faction!==faction||state.players[player].leaderUsed||!leaderEnabled(player))return false;return activateLeader(player,deferRender);}

function playerScore(player){return Object.keys(ROWS).reduce((sum,row)=>sum+rowCards(player,row).reduce((s,c)=>s+effectFor(c,row,rowCards(player,row)),0),0);}
function faction(p){return state.players[p].faction||leaderFor(p)?.faction||'';}
function prepareRoundCarry(){
 if(state.roundCarry?.from===state.round)return state.roundCarry;
 const plan={from:state.round,to:state.round+1,monsters:{},skellige:{}};state.roundCarry=plan;
 for(const p of sides){
  if(faction(p)==='Чудовища'){
   const selected=randomUnits(state.cards.filter(c=>c.player===p&&ordinary(c)&&!isAvenger(c)),1);plan.monsters[p]=clone(selected);
   note(selected.length?'Оставьте на поле для следующего раунда: '+selectionText(selected)+'. Выбран случайно; остальные отряды отправьте в отбой.':'На поле не было подходящих обычных отрядов для способности Чудовищ.',null,{player:p,ability:'faction',message:'monsters',sourceName:'Чудовища · следующий раунд',selection:clone(selected),carryTo:plan.to});
  }
  if(plan.to===3&&faction(p)==='Скеллиге'){
   const pool=[...state.graveyard[p],...state.cards.filter(c=>c.player===p&&!isAvenger(c))].filter(ordinary),unique=[...new Map(pool.map(c=>[c.id,c])).values()];
   const selected=state.graveyardComplete?randomUnits(unique,2):[];plan.skellige[p]=clone(selected);
   note(!state.graveyardComplete?'Подготовьте к третьему раунду до двух случайных обычных отрядов из своего отбоя, включая отряды завершённого раунда. Герои и специальные карты не участвуют. История отбоя этой сохранённой партии неполная: выберите карты физически.':selected.length?'Для третьего раунда оставьте или верните на поле: '+selectionText(selected)+'. Если карта уже в отбое, достаньте её. Карты выбраны случайно; герои и специальные карты исключены.':'В вашем отбое нет подходящих обычных отрядов для возвращения в третьем раунде.',null,{player:p,ability:'faction',message:'skellige',incompleteGraveyard:!state.graveyardComplete,sourceName:'Скеллиге · подготовка третьего раунда',selection:clone(selected),carryTo:3});
  }
 }
 return plan;
}
function settle(){if(state.phase!=='playing')return;if(state.abilityLog.some(e=>!e.done&&e.targets?.some(id=>state.cards.some(c=>c.id===id))))throw gameError('Remove the indicated Scorch targets and confirm first');const scores={top:playerScore('top'),bottom:playerScore('bottom')};let winner=scores.top>scores.bottom?'top':scores.bottom>scores.top?'bottom':null;if(!winner&&(faction('top')==='Нильфгаард')!==(faction('bottom')==='Нильфгаард'))winner=faction('top')==='Нильфгаард'?'top':'bottom';for(const p of sides){state.players[p].passed=true;if(p!==winner)state.players[p].lives=Math.max(0,state.players[p].lives-1);else state.players[p].rounds++;}const dead=sides.filter(p=>state.players[p].lives<=0);state.phase=dead.length?'match-ended':'round-ended';state.result={round:state.round,scores,winner,matchWinner:dead.length===1?(dead[0]==='top'?'bottom':'top'):null};state.roundHistory.push(clone(state.result));sound('round');if(state.phase==='round-ended')prepareRoundCarry();}
function requireSide(p){if(!sides.includes(p))throw gameError('Unknown player');return p;}
function action(a){
 a=ids.migrate(a);
 const before=[...state.cards];
 const opening=state.round===1&&state.phase==='playing'&&!hasPlayedOpeningTurn();
 actionBody(a);
 if(!['next-round','new-game','import'].includes(a?.type))trackDiscard(before,a?.type!=='clear-board');
 if(opening&&(a.type==='camera'||(a.type==='player'&&a.key==='leader')))syncOpeningDrawHints();
 if(state.round===1&&!state.firstTurnStarted&&hasPlayedOpeningTurn())state.firstTurnStarted=true;
}
function actionBody(a){if(!a||typeof a.type!=='string')throw gameError('Missing action');
 if(a.type==='pin-catalog'){if(!state.matchCatalog&&Array.isArray(a.cards))state.matchCatalog=prepare(a.cards);return;}
 if(a.type==='restore-card-counting')return;
 if(a.type==='prepare-round-carry'){if(state.phase==='round-ended')prepareRoundCarry();return;}
 if(a.type==='new-game'){const previous=state;state=blank();state.leaderPlacements={};state.registry=previous.registry;state.decks=previous.decks;for(const p of sides){state.players[p].name=previous.players[p].name;state.players[p].faction=previous.players[p].faction||'';}state.startingPlayer=Math.random()<.5?'top':'bottom';return;}
 if(a.type==='pass'){requireSide(a.player);if(state.phase==='playing'){state.players[a.player].passed=true;if(sides.every(p=>state.players[p].passed))settle();}return;}
 if(a.type==='finish-round'){settle();return;}
 if(a.type==='next-round'){
  if(state.phase!=='round-ended')throw gameError('Both players must pass first');
  const previousWinner=state.result?.winner,kept=state.cards.filter(isAvenger),plan=prepareRoundCarry(),monsterChoices=plan.monsters;
  for(const selected of Object.values(monsterChoices))for(const chosen of selected){const card=state.cards.find(c=>c.id===chosen.id);if(card)kept.push(card);}
  const discarded=state.cards.filter(card=>!kept.some(c=>c.id===card.id));
  for(const card of discarded){archiveBear(card);discard(card);}
  // Discarded summoners may still be visible while players clear the mat.
  const retiredSummoners=new Set([...discarded.filter(retailSummon).map(c=>c.id),
    ...cameraSpecials().filter(c=>retailSummon(c)&&(state.suppressedCamera||[]).includes(c.id)).map(c=>c.id)]);
  state.round++;state.phase='playing';state.cards=kept;state.cameraSlots=Object.fromEntries(Object.entries(state.cameraSlots).map(([zone,cards])=>[zone,cards.filter(c=>kept.some(k=>k.id===c.id)||retiredSummoners.has(c.id))]).filter(([,cards])=>cards.length));state.weather=[];state.horns=blank().horns;state.leaderHorns={};state.ignoredWeather=[];state.suppressedCamera=[...retiredSummoners];
  delete state.earlySummons;
  delete state.earlyBovines;
  for(const card of [...kept])if(isAvenger(card))turnCow(card);
  for(const card of discarded){const targetId=retailSummon(card);if(targetId)summonFromDiscard(card.player,targetId);}
  for(const card of state.cards)if(monsterChoices[card.player]?.some(c=>c.id===card.id)&&card.source!=='camera'){card.source='virtual';delete card.zoneId;}
  for(const p of sides){state.players[p].passed=false;
   if(p===previousWinner&&faction(p)==='Королевства Севера')note('За победу возьмите одну карту из колоды.',null,{player:p,message:'northern-realms'});
  }state.result=null;return;
 }
 if(a.type==='ack'){const event=state.abilityLog.find(e=>e.id===a.id);if(event&&!event.done){if(event.targets?.length){const cows=state.cards.filter(c=>event.targets.includes(c.id)&&isAvenger(c)),ids=new Set(event.targets.filter(id=>!cows.some(c=>c.id===id)));for(const card of state.cards)if(ids.has(card.id))archiveBear(card);state.cards=state.cards.filter(c=>!ids.has(c.id));state.suppressedCamera=[...new Set([...(state.suppressedCamera||[]),...ids])];for(const card of cows)turnCow(card);}event.done=true;}return;}
 if(a.type==='player'){requireSide(a.player);if(!['name','leader','faction'].includes(a.key))throw gameError('Unknown field');state.players[a.player][a.key]=String(a.value||'').slice(0,160);return;}
 if(a.type==='counter'){requireSide(a.player);if(!['deck','discard'].includes(a.key))throw gameError('Unknown counter');state.players[a.player][a.key]=Math.max(0,Math.min(999,state.players[a.player][a.key]+Number(a.delta||0)));return;}
 if(a.type==='deck'){requireSide(a.player);if(!catalog.some(c=>c.id===a.cardId))throw gameError('Card not found');const deck=state.decks[a.player];deck[a.cardId]=Math.max(0,Math.min(99,(deck[a.cardId]||0)+Number(a.delta||0)));if(!deck[a.cardId])delete deck[a.cardId];return;}
 if(a.type==='registry'){if(!Array.isArray(a.cards)||a.cards.length>500)throw gameError('Invalid catalog');state.registry=a.cards;return;}
 if(state.phase!=='playing')return;
 if(a.type==='camera'){
  if(!Array.isArray(a.updates)||a.updates.length>40)throw gameError('Too many zones');
  for(const u of a.updates)if(!u.leaderBack&&(!Array.isArray(u.entries)||u.entries.length>12))throw gameError('Too many cards');
  if(state.matchCatalog){
   const known=new Set(state.matchCatalog.map(card=>card.id));
   const ids=new Set(a.updates.flatMap(update=>update.leaderBack?[]:update.entries.map(entry=>entry.cardId)));
   state.matchCatalog.push(...catalog.filter(card=>card.id.startsWith('custom-camera-')&&ids.has(card.id)&&!known.has(card.id)));
  }
  if(a.audioObserved!==undefined){if(!Array.isArray(a.audioObserved)||a.audioObserved.length>40)throw gameError('Too many audio zones');observeAudio(a.audioObserved);}
  applyCameraBatch(a.updates);return;
 }
 if(a.type==='leader'){activateLeader(requireSide(a.player));return;}
 if(a.type==='horn'){requireSide(a.player);if(!ROWS[a.row])throw gameError('Unknown row');state.horns[a.player][a.row]=!state.horns[a.player][a.row];return;}
 if(a.type==='weather'){if(['frost','fog','rain'].includes(a.weather)&&!state.weather.includes(a.weather))sound('weather',{row:null,abilities:[],name:a.weather,weather:[a.weather]});if(a.weather==='clear')clearWeatherEffect();else if(['frost','fog','rain'].includes(a.weather))state.weather=state.weather.includes(a.weather)?state.weather.filter(w=>w!==a.weather):[...state.weather,a.weather];return;}
 if(a.type==='remove-card'){const removed=state.cards.find(c=>c.id===a.id);if(removed&&isAvenger(removed)){turnCow(removed);return;}for(const card of state.cards)if(card.id===a.id)archiveBear(card);state.cards=state.cards.filter(c=>c.id!==a.id);state.suppressedCamera=[...new Set([...(state.suppressedCamera||[]),a.id])];return;}
 if(a.type==='add-card'){requireSide(a.card.player);if(!ROWS[a.card.row])throw gameError('Unknown row');const definition=catalog.find(c=>c.id===a.card.registryId)||{},card={...restoreBear(definition,a.card.player),...a.card,id:uid(),name:String(a.card.name||definition.name||'Отряд').slice(0,160),power:Math.max(0,Math.min(999,Number(a.card.power)||0)),source:'manual'};if(card.formRegistryId){const form=allCards().find(c=>c.id===card.formRegistryId);if(form)Object.assign(card,form,{id:card.id,registryId:a.card.registryId||definition.id,row:a.card.row,player:a.card.player,source:'manual'});}state.cards.push(card);arrival(card);transformBerserkers();return;}
 if(a.type==='clear-board'){state.cards=[];state.cameraSlots={};state.weather=[];state.horns=blank().horns;state.suppressedCamera=[];state.ignoredWeather=[];state.boardEpoch=(state.boardEpoch||0)+1;return;}
 throw gameError('Unknown action');
}
function view(){const scores={top:playerScore('top'),bottom:playerScore('bottom')};return {gameId:state.gameId,round:state.round,phase:state.phase,startingPlayer:state.startingPlayer,players:clone(state.players),scores,result:state.result||null,hints:state.abilityLog.filter(e=>!e.done&&(e.round===undefined||e.round===state.round||e.carryTo===state.round)).map(e=>({...clone(e),targetInfo:(e.targetInfo||[]).map(t=>({...t,present:state.cards.some(c=>c.id===t.id)}))}))};}
return {action,state:()=>state,view,score:playerScore,optionsFor,activeWeather,leaderEnabled};}
function reduce(state,action){const game=create(state);game.action(action);return game.state();}
function view(state){return create(state).view();}
return {blank,normalize,create,reduce,view,catalog:()=>catalog,setCatalog:cards=>{catalog=prepare(cards);}};
});
