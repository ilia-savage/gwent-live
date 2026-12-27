(function(root){
'use strict';
// No scoreboard renderer, cover library or game audio on the capture device.
if(root.GwentGame)return;
const $=id=>document.getElementById(id);
const locale=root.GwentLocale,t=locale?.text||((ru)=>ru);
let state=null,session=null,pinnedCatalog=null,liveCatalog=null,availableCards=null;
function registry(){
  const pinned=state?.matchCatalog,live=root.GwentModel.catalog();
  if(!pinned)return live;
  if(pinned!==pinnedCatalog||live!==liveCatalog){
    pinnedCatalog=pinned;liveCatalog=live;
    const ids=new Set(pinned.map(card=>card.id));
    availableCards=[...pinned,...live.filter(card=>card.id.startsWith('custom-camera-')&&!ids.has(card.id))];
  }
  return availableCards;
}
function connection(online){
  $('camera-connection').textContent=online?t('Синхронизировано с сервером','Synced with server'):t('Нет связи с сервером · счёт сохранён','Offline · score saved');
  $('camera-connection').classList.toggle('offline',!online);
}
function receive(doc){
  const previous=state;state=doc.state;
  const leaderTip=$('recognition-leader-tip');
  if(leaderTip)leaderTip.hidden=!!(state?.players.top.leader&&state?.players.bottom.leader);
  if(!state){$('camera-game-note').textContent=t('Сначала откройте «Игра и счёт»: начните партию или перенесите сохранённую игру на сервер. Калибровку камеры уже можно настроить.','Start or continue a match from the Game page. You can set up the camera now.');return;}
  const newMatch=!previous||previous.gameId!==state.gameId;
  const newRound=previous&&previous.round!==state.round;
  const startRound=state.phase==='playing'&&(newMatch||newRound);
  if(startRound||previous&&(newMatch||newRound||(previous.boardEpoch||0)!==(state.boardEpoch||0)||previous.phase==='playing'&&state.phase!=='playing')){
    root.dispatchEvent(new CustomEvent('gwent-round-reset',{detail:{startRound}}));
  }
  for(const side of ['top','bottom']){
    const name=doc.view.players[side].name;
    $('camera-'+side+'-name').textContent=locale?locale.playerName(name):name;
    $('camera-'+side+'-score').textContent=doc.view.scores[side];
  }
  $('camera-round').textContent=t('Раунд ','Round ')+state.round+(state.phase==='match-ended'?t(' · матч окончен',' · match ended'):state.phase==='round-ended'?t(' · завершён',' · ended'):'');
  const hints=doc.view.hints.length;
  const hintNote=hints?t('Есть подсказки и действия: '+hints+'. Откройте страницу игры. ',hints+' hints or actions are available on the Game page. '):'';
  $('camera-game-note').textContent=state.phase!=='playing'
    ?t('Раунд завершён. Перейдите на страницу игры для продолжения; камера не меняет счёт завершённого раунда.','The round has ended. Open the Game page to continue. The final score is saved.')
    :hintNote+t('Держите эту страницу открытой на телефоне с камерой. Звуки и управление партией — на странице игры.','Keep this page open on the camera phone. Match controls and audio are on the Game page.');
}
async function act(action){
  if(!session?.connected)throw new Error(t('Нет связи с сервером. Дождитесь подключения и повторите.','Disconnected. Try again when the server is back.'));
  if(!state)throw new Error(t('Сначала начните или перенесите партию на основной странице.','Start or continue a match from the Game page first.'));
  if(state.phase!=='playing')return;
  return session.command(action);
}
root.GwentGame={
  registry,
  applyCamera:(zoneId,entries)=>act({type:'camera',updates:[{zoneId,entries}]}),
  applyCameraBatch:(updates,audioObserved)=>updates.length||audioObserved!==undefined?act({type:'camera',updates,...(audioObserved!==undefined?{audioObserved}:{})}):undefined,
  observeLeaderBack:(player,faction)=>act({type:'camera',updates:[{zoneId:player+'-leader',leaderBack:faction}]}),
  getCards:()=>state?.cards.map(card=>({...card}))||[],
  score:player=>session?.document?.view?.scores[player]||0,
  notify:text=>{$('camera-connection').textContent=text;}
};
session=root.GwentSession.connect({onState:receive,onConnection:connection});
root.addEventListener('pagehide',()=>session.stop());
root.addEventListener('pageshow',event=>{if(event.persisted)session=root.GwentSession.connect({onState:receive,onConnection:connection});});
})(globalThis);
