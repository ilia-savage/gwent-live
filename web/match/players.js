'use strict';
const {HintFeed,requiresAction,scorchResolved,INFO_LIFETIME}=typeof module!=='undefined'&&module.exports?require('./hint-feed'):globalThis.GwentHints;
if(typeof module!=='undefined')module.exports={HintFeed,requiresAction,scorchResolved,INFO_LIFETIME};
(()=>{
  if(typeof document==='undefined')return;
  const $=id=>document.getElementById(id),sides=['top','bottom'];
  const locale=globalThis.GwentLocale;
  const t=locale?.text||((ru)=>ru);
  const playerName=locale?.playerName||((name)=>name);
  const rowName=locale?.row||((row)=>({melee:'рукопашный',ranged:'дальнобойный',siege:'осадный'}[row]||''));
  const feed=new HintFeed();
  let current=null,online=false,signature='',shown=new Set();

  async function act(action){
    try{await session.command(action);}
    catch(error){$('connection').textContent=error.message;}
  }

  function updatePassButtons(view){
    for(const side of sides)$(side+'-pass').disabled=!online||view?.phase!=='playing'||view.players[side].passed;
    $('next-round').disabled=!online||view?.phase!=='round-ended';
    $('new-game').disabled=!online;
    const restart=$('new-game'),ended=view?.phase==='match-ended';
    restart.classList.toggle('match-new',ended);
    restart.querySelector('svg').toggleAttribute('hidden',ended);
    const restartLabel=restart.querySelector('.new-match-label');
    restartLabel.hidden=!ended;
    restartLabel.textContent=t('Новая партия','New match');
    const restartTitle=ended?restartLabel.textContent:t('Перезапустить партию','Restart match');
    restart.setAttribute('aria-label',restartTitle);
    restart.title=restartTitle;
  }

  function render(doc){
    current=doc;
    if(doc.audio)globalThis.GwentAudio?.observeState(doc.audio);
    const v=doc.view;
    updatePassButtons(v);
    if(!v){
      $('match-message').textContent=t('Подключите телефон с камерой или начните новую партию.','Connect a camera phone or start a new match.');
      return;
    }
    const name=side=>playerName(v.players[side].name);
    for(const side of sides){
      const player=v.players[side];
      $(side+'-name').textContent=name(side);
      $(side+'-score').textContent=v.scores[side];
      const gems=$(side+'-lives');
      gems.replaceChildren(...[0,1].map(i=>{
        const gem=document.createElement('i');
        gem.className='gem'+(i<player.lives?'':' lost');
        return gem;
      }));
      gems.setAttribute('aria-label',t('Жизней: ','Lives: ')+player.lives);
      $(side+'-first').textContent=v.round===1&&v.startingPlayer===side?t('Первый ход за вами','You play first'):'';
      const button=$(side+'-pass');
      button.textContent=t('ПАС','PASS')+(player.passed?' ✓':'');
      button.classList.toggle('passed',player.passed);
    }
    $('round').textContent=t('Раунд ','Round ')+v.round;
    $('next-round').hidden=v.phase!=='round-ended';
    let message=v.startingPlayer&&v.round===1?t('Первый ход: ','Plays first: ')+name(v.startingPlayer):'';
    if(v.result){
      message=v.result.winner?t('Раунд выиграл: ','Round winner: ')+name(v.result.winner):t('Ничья в раунде','Round drawn');
      if(v.phase==='match-ended')message=v.result.matchWinner?t('Матч выиграл: ','Match winner: ')+name(v.result.matchWinner):t('Матч окончен: ничья','Match drawn');
    }
    $('match-message').textContent=message;
    renderHints(v);
  }

  function renderHints(v){
    const hints=feed.visible(v),next=JSON.stringify([v.gameId,v.round,hints]);
    if(next===signature)return;
    signature=next;
    const hasNew=hints.some(h=>!shown.has(h.id));
    shown=new Set(hints.map(h=>h.id));
    for(const side of sides){
      const list=$(side+'-hints');
      list.replaceChildren();
      for(const hint of hints.filter(h=>h.shared||!h.player||h.player===side)){
        const panel=document.createElement('article');
        panel.className='hint '+(hint.ability||'');
        const title=document.createElement('b');
        title.textContent=(locale?locale.hintTitle(hint):hint.sourceName)||t('Подсказка','Hint');
        const body=document.createElement('p');
        body.textContent=locale?locale.hintText(hint):hint.text;
        panel.append(title,body);
        if(hint.targetInfo?.length){
          const targets=document.createElement('ul');
          for(const card of hint.targetInfo){
            const item=document.createElement('li');
            const owner=card.player===side?t('ваша','yours'):t('противника','opponent’s');
            const status=card.present?'':t(' · уже убрана',' · already removed');
            item.textContent=[locale?locale.cardName(card):card.name,t('сила ','strength ')+card.power,owner,rowName(card.row)].join(' · ')+status;
            targets.append(item);
          }
          panel.append(targets);
        }
        const button=document.createElement('button');
        button.textContent=requiresAction(hint)?t('Карты убраны','Cards removed'):t('Скрыть','Dismiss');
        button.onclick=()=>act({type:'ack',id:hint.id});
        panel.append(button);
        list.append(panel);
      }
      if(!list.children.length){
        const body=document.createElement('p');
        body.className='quiet';
        body.textContent=t('Ожидаю карты со способностями.','Hints appear when a card with an ability is played.');
        list.append(body);
      }
      if(hasNew)list.scrollTop=0;
    }
  }

  setInterval(()=>{if(current?.view)renderHints(current.view);},1000);
  const connect=()=>GwentSession.connect({
    viewOnly:true,
    onState:render,
    onConnection(connected){
      online=connected;
      $('connection').textContent=connected?t('Синхронизировано','Synced'):t('Нет связи · показан последний счёт','Offline · showing last known score');
      $('connection').classList.toggle('offline',!connected);
      updatePassButtons(current?.view);
    }
  });
  let session=connect();
  globalThis.addEventListener?.('pagehide',()=>session.stop());
  globalThis.addEventListener?.('pageshow',event=>{if(event.persisted)session=connect();});
  for(const side of sides)$(side+'-pass').onclick=()=>act({type:'pass',player:side});
  $('next-round').onclick=()=>act({type:'next-round'});
  $('new-game').onclick=()=>{if(confirm(t('Перезапустить партию на всех устройствах? Счёт, жизни и раунды сбросятся.','Restart the shared match on all devices? Scores, lives and rounds will reset.')))act({type:'new-game'});};
})();
