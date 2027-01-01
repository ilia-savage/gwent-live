const {test}=require('node:test'),assert=require('node:assert/strict');
const {CardMemory}=require('../web/camera/recognition');
const M=require('../game/game-model');
const match=(id,x=.2,inliers=12)=>({cardId:id,card:{name:id},polygon:[[x,.2],[x+.07,.2],[x+.07,.34],[x,.34]],confidence:.65+inliers*.012,inliers});
test('confirmed cards survive arbitrary missed searches without removal evidence',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('ciri')],()=>false);
  for(let i=0;i<20;i++){const tracks=m.update('row',[],()=>false);assert.equal(tracks.length,1);assert.equal(tracks[0].confirmed,true);assert.equal(tracks[0].held,true);}
});
test('one unstable card does not prevent another card in the same row from counting',()=>{
  const m=new CardMemory();let tracks;
  for(let i=0;i<3;i++)tracks=m.update('row',[match('gunter',.2,8),...(i%2?[match('ciri',.4)]:[])],()=>false);
  assert.equal(tracks.find(t=>t.cardId==='gunter').confirmed,true);
});
test('removal requires three consecutive empty-location observations',()=>{
  const m=new CardMemory();m.update('row',[match('a')],()=>false);m.update('row',[match('a')],()=>false);
  assert.equal(m.update('row',[],()=>true).length,1);m.update('row',[],()=>false);
  assert.equal(m.update('row',[],()=>true).length,1);assert.equal(m.update('row',[],()=>true).length,1);assert.equal(m.update('row',[],()=>true).length,0);
});
test('different identity at same location replaces only after repeated confirmation',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('a')],()=>false);
  assert.equal(m.update('row',[match('b')],()=>false)[0].cardId,'a');
  const out=m.update('row',[match('b')],()=>false);assert.equal(out.length,1);assert.equal(out[0].cardId,'b');assert.equal(out[0].confirmed,true);
});
test('a new overlapping card must not replace an already confirmed lower card',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('lower',.2)],()=>false);
  let out;
  for(let i=0;i<12;i++)out=m.update('row',[match('upper',.23)],()=>false);
  assert.equal(out.length,2);assert.equal(out.find(t=>t.cardId==='lower').confirmed,true);
  assert.equal(out.find(t=>t.cardId==='lower').held,true);assert.equal(out.find(t=>t.cardId==='upper').confirmed,true);
  out=m.update('row',[match('lower',.2),match('upper',.7)],()=>false);
  assert.equal(out.length,2);assert.ok(out.every(t=>t.confirmed&&!t.held));
});
test('vertical partial covering preserves the hidden card until its own location is actually empty',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('lower')],()=>false);
  const upper=match('upper');upper.polygon=upper.polygon.map(([x,y])=>[x,y-.04]);
  for(let i=0;i<4;i++)m.update('row',[upper],()=>false);
  assert.equal(m.update('row',[upper],()=>false).filter(t=>t.confirmed).length,2);
  for(let i=0;i<3;i++)m.update('row',[],()=>true);
  assert.equal(m.update('row',[],()=>true).length,0);
});
test('covering a confirmed unit preserves both real game score and one sound per card',()=>{
  const m=new CardMemory(),lower='donar-an-hindar-skellige',upper='transformed-vildkaarl-skellige';let state=M.blank();
  const update=matches=>{const tracks=m.update('bottom-melee',matches,()=>false);state=M.reduce(state,{type:'camera',updates:[{zoneId:'bottom-melee',entries:tracks.filter(t=>t.confirmed).map(t=>({cardId:t.cardId}))}]});};
  update([match(lower)]);update([match(lower)]);const lowerId=state.cards[0].id;
  for(let i=0;i<8;i++)update([match(upper,.23)]);
  assert.equal(M.view(state).scores.bottom,19);assert.equal(state.cards.length,2);assert.equal(state.cards.find(c=>c.registryId===lower).id,lowerId);
  const sounds=state.soundEvents.length;update([match(lower),match(upper,.7)]);update([match(lower),match(upper,.7)]);
  assert.equal(M.view(state).scores.bottom,19);assert.equal(state.soundEvents.length,sounds);
});
test('identical physical copies are tracked separately',()=>{
  const m=new CardMemory();let out;for(let i=0;i<2;i++)out=m.update('row',[match('a',.2),match('a',.4)],()=>false);
  assert.equal(out.filter(t=>t.confirmed).length,2);
  for(let i=0;i<3;i++)out=m.update('row',[match('a',.2)],polygon=>polygon[0][0]>.3);
  assert.equal(out.length,1);assert.equal(out[0].polygon[0][0],.2);
});

test('confirmed card can jump to the other end of a row without a new copy or reconfirmation',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('ciri',.2)],()=>false);
  for(const x of [.8,.1,.7,.3]){const out=m.update('row',[match('ciri',x)],()=>false);assert.equal(out.length,1);assert.equal(out[0].confirmed,true);assert.equal(out[0].polygon[0][0],x);}
});

test('identity matching precedes position matching when two different cards exchange places',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('a',.2),match('b',.7)],()=>false);
  const out=m.update('row',[match('a',.7),match('b',.2)],()=>false);
  assert.equal(out.length,2);assert.ok(out.every(t=>t.confirmed));assert.equal(out.find(t=>t.cardId==='a').polygon[0][0],.7);
});

test('moving identical copies preserves their count; a visible extra copy is still new',()=>{
  const m=new CardMemory();for(let i=0;i<2;i++)m.update('row',[match('a',.2),match('a',.4)],()=>false);
  let out=m.update('row',[match('a',.7),match('a',.8)],()=>false);assert.equal(out.length,2);assert.ok(out.every(t=>t.confirmed));
  out=m.update('row',[match('a',.1),match('a',.7),match('a',.8)],()=>false);assert.equal(out.length,3);assert.equal(out.filter(t=>t.confirmed).length,2);
});
test('six-feature matches require four confirmations',()=>{
  const m=new CardMemory();for(let i=0;i<3;i++)assert.equal(m.update('row',[match('elf',.2,6)],()=>false)[0].confirmed,false);
  assert.equal(m.update('row',[match('elf',.2,6)],()=>false)[0].confirmed,true);
});
