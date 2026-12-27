(() => {
  const M=globalThis.GwentModel;
  const locale=globalThis.GwentLocale,t=locale?.text||((ru)=>ru);
  const cardName=locale?.cardName||((card)=>card.name);
  const playerName=locale?.playerName||((name)=>name);
  const factionName=locale?.faction||((name)=>name);
  let sessionClient=null,derivedModel=null;
  const model=()=>derivedModel??=M.create(state);
  const ROWS = {
    melee: { name: t("Рукопашный ряд","Close combat"), icon: "⚔", weather: "frost", label: t("Пронизывающий холод","Biting Frost") },
    ranged: { name: t("Дальнобойный ряд","Ranged"), icon: "➹", weather: "fog", label: t("Густой туман","Impenetrable Fog") },
    siege: { name: t("Осадный ряд","Siege"), icon: '<svg viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 23h24M9 23l7-13 8 13M16 10 10 3M7 3h7M16 10l10-6"/><circle cx="8" cy="27" r="3"/><circle cx="25" cy="27" r="3"/><circle cx="27" cy="3" r="2"/></svg>', weather: "rain", label: t("Ливень","Torrential Rain") },
  };
  const ABILITIES = {
    hero:t("Герой","Hero"),bond:t("Прочная связь","Tight Bond"),morale:t("Боевой дух","Morale Boost"),
    spy:t("Шпион","Spy"),medic:t("Медик","Medic"),horn:t("Командирский рог","Commander’s Horn"),
    muster:t("Двойник","Muster"),scorch:t("Казнь","Scorch"),berserker:t("Берсерк","Berserker"),mardroeme:t("Мардрём","Mardroeme")
  };
  const stateKey = "gwent-chronicles-v1";
  const blank=()=>M.blank();
  let state;
  try { state = { ...blank(), ...JSON.parse(localStorage.getItem(stateKey) || "null") }; } catch { state = blank(); }
  if (!state.players || !state.cards) state = blank();
  state.horns ||= blank().horns; state.weather ||= []; state.registry ||= []; state.players ||= {}; state.decks ||= {};
  delete state.library;
  ["top", "bottom"].forEach((player) => { state.players[player] = {...blank().players[player], ...state.players[player]}; });
  ["top", "bottom"].forEach((player) => { state.decks[player] ||= {}; });
  state.cameraSlots||={};state.abilityLog||=[];state.leaderHorns||={};
  ['top','bottom'].forEach(p=>{state.players[p].lives??=Math.max(0,2-state.players[p==='top'?'bottom':'top'].rounds);});

  const $ = (s) => document.querySelector(s);
  const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2,7)}`;
  const coverUrls = new Map();
  function coverDatabase() { return new Promise((resolve, reject) => { const request=indexedDB.open("gwent-card-covers",1); request.onupgradeneeded=()=>request.result.createObjectStore("covers"); request.onsuccess=()=>resolve(request.result); request.onerror=()=>reject(request.error); }); }
  async function applyCover(image, id) { if(!id) return; try {const card=allCards().find(c=>c.id===id);if(card?._edited){const url=card.images?.[0];if(url){image.src=url;image.hidden=false;}else{image.removeAttribute('src');image.hidden=true;}return;}let url=coverUrls.get(id); if(!url){const db=await coverDatabase();const blob=await new Promise((resolve,reject)=>{const req=db.transaction("covers").objectStore("covers").get(id);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});url=blob?URL.createObjectURL(blob):card?.images?.[0];if(!url)return;coverUrls.set(id,url);}image.src=url;image.hidden=false;}catch{} }
  function hydrateCovers() { document.querySelectorAll("img[data-cover-id]").forEach(image=>applyCover(image,image.dataset.coverId)); }
  function persist(){localStorage.setItem(stateKey,JSON.stringify(state));if(!sessionClient)$ ('#saved-status').textContent=t('Сохранено локально','Saved on this device');renderAbilityLog();}
  function act(action,defer=false){if(sessionClient){if(!sessionClient.connected)return Promise.reject(new Error(t('Нет связи с сервером. Действие не отправлено; повторите после подключения.','Disconnected. Try this action again when the server is back.')));return Promise.resolve().then(()=>{if(!sessionClient.document?.state&&!['import','new-game'].includes(action.type))throw new Error(t('Сначала перенесите текущую партию на сервер кнопкой продолжения партии','Continue the local match or start a new one first.'));return sessionClient.command(action);}).catch(error=>{$('#saved-status').textContent=error.message;throw error;});}const next=M.reduce(state,action),changed=JSON.stringify(next)!==JSON.stringify(state);state=next;derivedModel=null;if(changed&&!defer)render();return state;}
  function send(action){Promise.resolve(act(action)).catch(()=>{});}
  function cameraSpecials(){return Object.values(state.cameraSlots).flat();}
  function activeWeather(){const physical=cameraSpecials().filter(c=>!(state.ignoredWeather||[]).includes(c.id)).flatMap(c=>GwentRules.weatherFor(c));return physical.includes('clear')?[]:[...new Set([...state.weather,...physical])];}
  function clearWeatherEffect(){state.weather=[];state.ignoredWeather=cameraSpecials().filter(c=>c.type==='weather').map(c=>c.id);}
  function leaderFor(player){return allCards().find(c=>c.type==='leader'&&c.name===state.players[player].leader);}
  function leaderEnabled(player){return model().leaderEnabled(player);}
  function optionsFor(card){return model().optionsFor(card);}
  function effectFor(card, row, cards) {return GwentRules.scoreCard(card,cards,optionsFor(card));}
  function rowCards(player,row) { return state.cards.filter(c => c.player===player && c.row===row); }
  function renderBoard(player) {
    const board = document.getElementById(`${player}-board`); board.innerHTML="";
    const rows=Object.entries(ROWS);
    if(player==='top')rows.reverse();
    rows.forEach(([row, details]) => {
      const node = $("#row-template").content.firstElementChild.cloneNode(true);
      node.dataset.player=player; node.dataset.row=row;
      const icon=node.querySelector(".row-icon");
      if(row==='siege')icon.innerHTML=details.icon;
      else icon.textContent=details.icon;
      node.querySelector(".row-name").textContent=details.name;
      node.querySelector(".row-effect").textContent=activeWeather().includes(details.weather) ? details.label : t("Без погодного эффекта","No weather effect");
      const horn=node.querySelector(".horn-button"); horn.classList.toggle("active",!!optionsFor({player,row}).horn); horn.setAttribute("aria-pressed",!!optionsFor({player,row}).horn);
      const cards=rowCards(player,row); const score=cards.reduce((sum,card)=>sum+effectFor(card,row,cards),0);
      node.querySelector(".row-total").textContent=score;
      const slot=node.querySelector(".cards-slot");
      slot.dataset.emptyLabel=t('Положите карту в этот ряд','Place a card in this row');
      cards.forEach(card => { const cardNode=$("#card-template").content.firstElementChild.cloneNode(true); const p=effectFor(card,row,cards); cardNode.classList.toggle("hero",card.ability==="hero"); cardNode.dataset.id=card.id; const image=cardNode.querySelector(".unit-cover");image.dataset.coverId=card.formRegistryId||card.registryId||""; applyCover(image,image.dataset.coverId); cardNode.querySelector(".unit-power").textContent=p; cardNode.querySelector(".unit-title").textContent=cardName(card); const tags=[ABILITIES[card.ability],p!==card.power?`${card.power} → ${p}`:""].filter(Boolean); cardNode.querySelector(".unit-tags").textContent=tags.join(" · "); slot.append(cardNode); });
      board.append(node);
    });
  }
  function playerScore(player){return model().score(player);}
  function renderGems(player) { const el=$(`#${player}-gems`);el.setAttribute('aria-label',t('Осталось жизней: ','Lives left: ')+(state.players[player].lives??2)); el.innerHTML=""; for(let n=0;n<2;n++){const gem=document.createElement("i");gem.className=`gem ${n<(state.players[player].lives??2)?"won":""}`;el.append(gem);} }
  const printedEdition={
    'mysterious-elf-neutral':{name:'Аваллак’х (Таинственный эльф)'},
    'black-infantry-archer-nilfgaard':{name:'Лучник Чёрной Пехоты (Лучник Бурой Хоругви)'},
    'cow-neutral':{name:'Приманка (Корова)',row:'melee'},
    'bovine-defense-force-neutral':{name:'Приманенный бес (Скотские Вооруженные Силы)'}
  };
  let editionCatalog,optionsCatalog;
  function allCards() { const cards=globalThis.GwentFullCatalog || (state.registry.length ? state.registry : (globalThis.GwentCatalog || []));if(cards!==editionCatalog){for(const card of cards)if(printedEdition[card.id]&&!card._edited)Object.assign(card,printedEdition[card.id]);editionCatalog=cards;}return cards; }
  globalThis.addEventListener?.('gwent-registry-updated',()=>{for(const url of coverUrls.values())if(url.startsWith('blob:'))URL.revokeObjectURL(url);coverUrls.clear();derivedModel=null;renderCardOptions();renderLibrary();hydrateCovers();});
  function reconcileDecks(nextRegistry) {
    const before = allCards();
    ["top", "bottom"].forEach((player) => {
      const nextDeck = {};
      Object.entries(state.decks[player]).forEach(([id, count]) => {
        const previous = before.find(card => card.id === id);
        const replacement = previous && nextRegistry.find(card => card.name === previous.name && card.faction === previous.faction);
        nextDeck[replacement ? replacement.id : id] = (nextDeck[replacement ? replacement.id : id] || 0) + count;
      });
      state.decks[player] = nextDeck;
    });
  }
  let cardChoices=new Map(),leaderChoices=new Map(),optionsProfile=null;
  const visibleCatalog=()=>globalThis.GwentCatalogView.filter(allCards(),globalThis.GwentReferenceProfile,document.documentElement.lang);
  function inputChoices(cards){
    const counts=new Map();
    for(const card of cards){const name=cardName(card);counts.set(name,(counts.get(name)||0)+1);}
    return new Map(cards.map(card=>{
      const name=cardName(card);
      const label=counts.get(name)>1?name+' · '+(factionName(card.faction)||t('Моя карта','Custom card')):name;
      return [label,card];
    }));
  }
  function leaderLabel(value){
    for(const [label,card] of leaderChoices)if(card.name===value)return label;
    const card=allCards().find(card=>card.type==='leader'&&card.name===value);
    return card?cardName(card):value;
  }
  function renderCardOptions(){
    const cards=allCards();
    const profile=globalThis.GwentCatalogView.deck(globalThis.GwentReferenceProfile,document.documentElement.lang);
    if(optionsCatalog===cards&&optionsProfile===profile)return;
    optionsProfile=profile;
    optionsCatalog=cards;
    cardChoices=inputChoices(visibleCatalog());
    leaderChoices=inputChoices(visibleCatalog().filter(card=>card.type==='leader'));
    for(const [id,choices] of [['card-options',cardChoices],['leader-options',leaderChoices]]){
      $(`#${id}`).replaceChildren(...[...choices].map(([label,card])=>{
        const option=document.createElement('option');
        option.value=label;
        option.label=`${factionName(card.faction)||t('Моя карта','Custom card')} · ${card.power}`;
        return option;
      }));
    }
  }
  const normalizedName=locale?.searchKey||((value)=>value.trim().toLowerCase().replace(/[’‘]/g,"'"));
  function cardForInput(value,choices){
    const key=normalizedName(value);
    for(const [label,card] of choices)if(normalizedName(label)===key||normalizedName(card.name)===key)return card;
    return null;
  }
  function renderLibrary() {
    if(!$("#library-dialog").open)return;
    const list=$("#library-list"), query=normalizedName($("#library-search")?.value || ""); list.innerHTML="";
    $("#registry-status").textContent=t(`Общий реестр: ${allCards().length} карт. `,`Shared catalog: ${allCards().length} cards.`);
    const catalog=visibleCatalog().filter(card=>normalizedName([card.name,cardName(card),card.faction,factionName(card.faction),ABILITIES[card.ability]].join(" ")).includes(query));
    if(!catalog.length) list.innerHTML=t('<p>Карт по этому запросу нет. Обновите общий реестр или уточните название.</p>','<p>No matching cards. Try a different name or update the catalog.</p>');
    catalog.forEach(card=>{const item=document.createElement("div");item.className="library-item";const rowName=ROWS[card.row]?.name || (card.type === 'leader' ? t('Лидер','Leader') : card.type === 'weather' ? t('Погода','Weather') : t('Специальная карта','Special card'));item.innerHTML=`<div><b>${escapeHtml(cardName(card))}</b><small>${escapeHtml(factionName(card.faction) || t("Моя карта","Custom card"))} · ${card.power || "—"} · ${rowName}${ABILITIES[card.ability] ? ` · ${ABILITIES[card.ability]}` : ""}</small></div><div class="catalog-actions"></div>`;list.append(item);});
    for(let i=0;i<catalog.length;i++){const description=locale?locale.cardDescription(catalog[i]):catalog[i].description;if(description){const text=document.createElement('small');text.textContent=description;list.children[i]?.firstElementChild?.append(text);}}
    hydrateCovers();
    for(let i=0;i<catalog.length;i++){const card=catalog[i],button=document.createElement('button');button.type='button';button.className='catalog-preview';button.textContent='▶';button.setAttribute('aria-label',t('Прослушать: ','Play audio: ')+cardName(card));button.title=t('Прослушать эффект и доступную реплику карты','Play the card effect and available voice line');button.onclick=()=>GwentAudio.preview(card);list.children[i]?.lastElementChild?.append(button);}
  }
  function escapeHtml(value) { const el=document.createElement("span");el.textContent=value;return el.innerHTML; }
  let hintFeed=null,hintSignature='',shownHints=new Set();
  function renderAbilityLog(){
    hintFeed ||= new globalThis.GwentHints.HintFeed();
    const view=model().view(),hints=hintFeed.visible(view),signature=JSON.stringify([view.gameId,view.round,hints]);
    if(signature===hintSignature)return;
    hintSignature=signature;
    const hasNew=hints.some(hint=>!shownHints.has(hint.id));
    shownHints=new Set(hints.map(hint=>hint.id));
    const container=$('#ability-events');
    $('#game-hints').hidden=!hints.length;
    container.replaceChildren(...hints.map(hint=>{
      const panel=document.createElement('article');panel.className='ability-event '+(hint.ability||'');
      const title=document.createElement('b');title.textContent=(locale?locale.hintTitle(hint):hint.sourceName)||t('Подсказка','Hint');
      const body=document.createElement('p');body.textContent=locale?locale.hintText(hint):hint.text;
      panel.append(title,body);
      if(hint.targetInfo?.length){
        const targets=document.createElement('ul');
        for(const target of hint.targetInfo){
          const item=document.createElement('li');
          item.textContent=[cardName(target),t('сила ','strength ')+target.power,playerName(state.players[target.player]?.name||target.player),locale?.row(target.row)||ROWS[target.row]?.name||''].join(' · ')+(target.present?'':t(' · уже убрана',' · already removed'));
          targets.append(item);
        }
        panel.append(targets);
      }
      const button=document.createElement('button'),required=globalThis.GwentHints.requiresAction(hint);
      button.type='button';button.className='button'+(required?'':' button-quiet');
      button.textContent=required?t('Карты убраны','Cards removed'):t('Скрыть','Dismiss');
      button.onclick=()=>send({type:'ack',id:hint.id});panel.append(button);
      return panel;
    }));
    if(hasNew)container.scrollTop=0;
  }
  function applyCamera(zoneId,entries,deferRender=false){return act({type:'camera',updates:[{zoneId,entries}]},deferRender);}
  function applyCameraBatch(updates){if(!updates.length||state.phase&&state.phase!=='playing')return;return act({type:'camera',updates});}
  function activateLeader(player){return act({type:'leader',player});}
  function observeLeaderBack(player,faction,defer=false){const card=leaderFor(player);if(!card||card.faction!==faction||GwentRules.leaderEffect(card).passive||state.players[player].leaderUsed||!leaderEnabled(player))return false;const result=act({type:'leader',player},defer);return sessionClient?result:true;}
  globalThis.GwentGame={registry:allCards,applyCamera,applyCameraBatch,observeLeaderBack,score:playerScore,notify:text=>{$('#saved-status').textContent=text;},getCards:()=>state.cards.map(c=>({...c}))};
  $('#activate-top-leader').onclick=()=>send({type:'leader',player:'top'});$('#activate-bottom-leader').onclick=()=>send({type:'leader',player:'bottom'});
  $('#top-leader').setAttribute('list','leader-options');$('#bottom-leader').setAttribute('list','leader-options');
  for(const player of ['top','bottom']){
    $(`#${player}-faction`).onchange=e=>send({type:'player',player,key:'faction',value:e.target.value});
  }
  function render(){
    renderCardOptions();
    for(const side of ['top','bottom']){
      const player=state.players[side],field=key=>$(`#${side}-${key}`);
      renderBoard(side);
      renderGems(side);
      field('score').textContent=playerScore(side);
      field('pass-state').textContent=player.passed?t('ПАС','PASS'):state.round===1&&state.startingPlayer===side?t('Первый ход','Plays first'):'';
      if(document.activeElement!==field('name'))field('name').value=playerName(player.name);
      if(document.activeElement!==field('leader'))field('leader').value=leaderLabel(player.leader);
      field('leader-name').textContent=leaderLabel(player.leader)||t('Не выбран','No leader selected');
      $(`#activate-${side}-leader`).disabled=!!GwentRules.leaderEffect(leaderFor(side)).passive;
      field('faction').value=player.faction||'';
    }
    $("#round-number").textContent=state.round;
    document.querySelectorAll("[data-weather]").forEach(button=>button.classList.toggle("active",state.weather.includes(button.dataset.weather)));
    const finish=$('[data-action="finish-round"]');
    finish.textContent=state.phase==='round-ended'?t('Следующий раунд','Next round'):t('Завершить раунд','End round');
    finish.disabled=state.phase==='match-ended';
    finish.classList.toggle('next-round-ready',state.phase==='round-ended');
    finish.hidden=state.phase==='match-ended';
    const restart=$('#new-game'),ended=state.phase==='match-ended';
    restart.classList.toggle('match-new',ended);
    restart.querySelector('svg').toggleAttribute('hidden',ended);
    const restartLabel=restart.querySelector('.new-match-label');
    restartLabel.hidden=!ended;
    restartLabel.textContent=t('Новая партия','New match');
    const restartTitle=ended?restartLabel.textContent:t('Перезапустить партию','Restart match');
    restart.setAttribute('aria-label',restartTitle);
    restart.title=restartTitle;
    renderLibrary();
    persist();
  }
  function finishRound(){send({type:state.phase==='round-ended'?'next-round':'finish-round'});}

  $("#card-form").addEventListener("submit",event=>{
    event.preventDefault();
    const form=event.currentTarget;
    if(!form.elements.registryId.value)fillKnownCard(form.elements.name.value);
    const data=Object.fromEntries(new FormData(form));
    const known=data.registryId&&allCards().find(card=>card.id===data.registryId);
    send({type:'add-card',card:{registryId:data.registryId,name:known?known.name:data.name.trim(),power:Number(data.power),player:data.player,row:data.row,ability:data.ability}});
    form.reset();
    form.elements.power.value=5;
  });
  $("#card-name").addEventListener("input",()=>$("#card-form").elements.registryId.value="");
  function fillKnownCard(value){
    const selected=cardForInput(value,cardChoices);
    if(!selected)return;
    const fields=$("#card-form").elements;
    fields.registryId.value=selected.id;
    fields.power.value=selected.power;
    fields.row.value=selected.row||"melee";
    fields.ability.value=selected.ability||"none";
  }
  $("#card-name").addEventListener("change",event=>fillKnownCard(event.target.value));
  document.addEventListener('click',event=>{const remove=event.target.closest('.delete-card');if(remove){send({type:'remove-card',id:remove.closest('.unit-card').dataset.id});return;}const horn=event.target.closest('.horn-button');if(horn){const row=horn.closest('.battle-row');send({type:'horn',player:row.dataset.player,row:row.dataset.row});return;}const weather=event.target.closest('[data-weather]');if(weather){send({type:'weather',weather:weather.dataset.weather});return;}if(event.target.dataset.action==='finish-round')finishRound();});
  for(const player of ['top','bottom']){
    $(`#${player}-name`).addEventListener('change',e=>send({type:'player',player,key:'name',value:e.target.value}));
    $(`#${player}-leader`).addEventListener('change',e=>{
      const leader=cardForInput(e.target.value,leaderChoices);
      send({type:'player',player,key:'leader',value:leader?.name||e.target.value});
    });
  }
  $('#new-game').addEventListener('click',()=>{if(confirm(t('Перезапустить партию на всех устройствах? Счёт, жизни и раунды сбросятся. Реестр и составы колод сохранятся.','Restart the shared match on all devices? Scores, lives and rounds will reset. The catalog and deck lists will be kept.')))send({type:'new-game'});});
  $('[data-action="clear-board"]').onclick=()=>{
    if(confirm(t('Очистить игровое поле на всех устройствах?','Clear the board on all devices?')))send({type:'clear-board'});
  };
  const dialog=$("#library-dialog"); $("#open-library").addEventListener("click",()=>{dialog.showModal();renderLibrary();}); $(".close-dialog").addEventListener("click",()=>dialog.close());
  $("#import-catalog").addEventListener("click",async()=>{const button=$("#import-catalog"),status=$("#registry-status");button.disabled=true;status.textContent=t("Загружаю и разбираю общую базу…","Importing the shared catalog…");try{const response=await fetch("/api/registry/duskworld",{method:"POST"});const data=await response.json();if(!response.ok)throw new Error((globalThis.GwentLocale?.serverError?.(data.error) ?? data.error)||t("Не удалось импортировать реестр","Could not import the catalog"));await act({type:'registry',cards:data.cards});status.textContent=t(`Импортировано ${data.cards.length} карт в общий реестр.`,`Imported ${data.cards.length} cards into the shared catalog.`);}catch(error){status.textContent=t("Импорт недоступен. Откройте приложение через node server.js и проверьте соединение.","Catalog import is unavailable. Check the server connection.");}finally{button.disabled=false;}});
  $("#library-search").addEventListener("input",renderLibrary);
  $("#export-button").addEventListener("click",()=>{const data={registry:allCards(),decks:state.decks};const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const link=document.createElement("a");link.href=URL.createObjectURL(blob);link.download="gwent-russian-card-registry.json";link.click();URL.revokeObjectURL(link.href);});
  const manualControls=$('#manual-controls'),phoneButton=$('#game-connect-phone'),prefs=globalThis.GwentPreferences;
  let playMode;
  function applyPlayMode(){
    const next=prefs.get('play-mode'),camera=next==='camera';
    if(playMode!==next)manualControls.open=!camera;
    playMode=next;
    const separatePhone=camera&&prefs.get('camera-device')==='phone'&&!!globalThis.GwentDesktop?.connectPhone;
    $('#game-camera-link').hidden=!camera||separatePhone;
    phoneButton.hidden=!separatePhone;
  }
  $('.quick-card').onclick=event=>{
    event.preventDefault();
    manualControls.open=true;
    $('#card-name').focus();
  };
  phoneButton.onclick=async()=>{
    try{await globalThis.GwentDesktop.connectPhone(document.documentElement.lang);}
    catch(error){$('#saved-status').textContent=error.message;}
  };
  applyPlayMode();
  $('#import-local-game').onclick=()=>send({type:'import',state});
  const localMatch=state.startingPlayer||state.round>1||state.cards.length||state.abilityLog.length||Object.keys(state.cameraSlots).length;
  const setup=globalThis.GwentSetup.attach({
    hasMatch:()=>!!sessionClient?.document?.state,
    hasLocalMatch:()=>!!localMatch,
    startMatch:()=>act({type:'import',state:localMatch?state:M.reduce(state,{type:'new-game'})}),
    onComplete:applyPlayMode
  });
  if(globalThis.GwentDesktop&&!localMatch)setup.offer();
  const connect=()=>GwentSession.connect({onState:doc=>{$('#sync-setup').hidden=!!doc.state||!localMatch;if(!doc.state){if(!localMatch)setup.offer();return;}setup.refresh();window.dispatchEvent(new CustomEvent('gwent-game-state',{detail:doc.state}));const reset=state.gameId!==doc.state.gameId||state.round!==doc.state.round||(state.boardEpoch||0)!==(doc.state.boardEpoch||0)||state.phase==='playing'&&doc.state.phase!=='playing';state=doc.state;derivedModel=null;if(reset)window.dispatchEvent(new Event('gwent-round-reset'));render();},onConnection:(online)=>{
    const hasMatch=!!sessionClient?.document?.state;
    const status=$('#saved-status');
    status.dataset.connection=online?'online':'offline';
    status.textContent=!online?t('Нет связи с сервером · счёт сохранён','Offline · score saved')
      :hasMatch?t('Счёт синхронизирован','Score synced'):t('Нет активной партии','No active match');
  }});
  sessionClient=connect();
  window.addEventListener('pagehide',()=>sessionClient.stop());
  window.addEventListener('pageshow',event=>{if(event.persisted){applyPlayMode();sessionClient=connect();}});
  setInterval(renderAbilityLog,1000);
  render();
})();
