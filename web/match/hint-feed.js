(function(root){
'use strict';
const INFO_LIFETIME=20000;
function scorchResolved(hint){
  return !!hint.targets?.length&&hint.targets.every(id=>hint.targetInfo?.some(card=>card.id===id&&card.present===false));
}
function requiresAction(hint){
  // Only scorch's frozen removal targets need an explicit acknowledgement.
  return !!hint.targets?.length&&!scorchResolved(hint);
}
class HintFeed{
  constructor(){this.board=null;this.firstSeen=new Map();this.clearedSince=new Map();}
  visible(view,now=Date.now()){
    const board=view.gameId+'|'+view.round;
    if(board!==this.board){this.board=board;this.firstSeen.clear();this.clearedSince.clear();}
    const hints=view.hints||[],active=new Set(hints.map(h=>h.id));
    for(const id of this.firstSeen.keys())if(!active.has(id))this.firstSeen.delete(id);
    for(const id of this.clearedSince.keys())if(!active.has(id))this.clearedSince.delete(id);
    for(const hint of hints)if(!this.firstSeen.has(hint.id))this.firstSeen.set(hint.id,now);
    for(const hint of hints){
      if(!scorchResolved(hint))this.clearedSince.delete(hint.id);
      else if(!this.clearedSince.has(hint.id))this.clearedSince.set(hint.id,now);
    }
    return hints.filter(hint=>requiresAction(hint)||now-(scorchResolved(hint)?this.clearedSince.get(hint.id):Number.isFinite(hint.createdAt)?hint.createdAt:this.firstSeen.get(hint.id))<INFO_LIFETIME).slice().reverse();
  }
}
const api={HintFeed,requiresAction,scorchResolved,INFO_LIFETIME};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.GwentHints=api;
})(globalThis);
