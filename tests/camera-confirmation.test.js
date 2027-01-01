const {test}=require('node:test');
const assert=require('node:assert/strict');
const {ScanSchedule,CardMemory}=require('../web/camera/recognition');
const row='bottom-melee';
const card=id=>({id,type:'unit',name:id});
function hit(id,x=.1,method){
  return {cardId:id,card:card(id),inliers:24,confidence:.94,method,
    polygon:[[x,.1],[x+.1,.1],[x+.1,.25],[x,.25]]};
}
function correct(memory,target,id,n=1){
  const next=memory.edit(row,target,id?card(id):null,n);
  assert.ok(next);
  memory.zones.set(row,next);
  return next;
}
const counted=tracks=>tracks.filter(t=>t.confirmed).map(t=>t.cardId).sort();
test('a correction follows both observed and corrected IDs across a row while neighbors change',()=>{
  const memory=new CardMemory();
  const scan=(cards,empty=()=>false)=>memory.update(row,cards,empty);
  const first=[hit('a'),hit('b',.7)];
  scan(first);
  const [a,b]=scan(first);
  const draft=memory.edit(row,a.trackId,card('x'));
  assert.deepEqual(counted(memory.zones.get(row)),['a','b']); // uncommitted
  memory.zones.set(row,draft);
  for(const id of ['a','x','a']){
    const next=scan([hit(id,.78),hit('b',.1)]);
    assert.deepEqual(counted(next),['b','x']);
    assert.equal(next[0].trackId,a.trackId);
    assert.equal(next[1].trackId,b.trackId);
    assert.equal(next[0].polygon[0][0],.78);
  }
  for(let i=0;i<4;i++)scan([hit('a',.78),hit('c',.4)],p=>p[0][0]<.2);
  assert.deepEqual(counted(memory.zones.get(row)),['c','x']);
  assert.equal(memory.edit(row,b.trackId,card('lost')),null);
  correct(memory,a.trackId,null);
  scan([hit('a',.78)]);
  assert.deepEqual(counted(scan([hit('a',.78)])),['a','c']);
});
test('only the selected duplicate changes, even as the copies move',()=>{
  const m=new CardMemory();
  const initial=[hit('a'),hit('a',.6)];
  m.update(row,initial);
  const [,copy]=m.update(row,initial);
  correct(m,copy.trackId,'x');
  assert.deepEqual(counted(m.update(row,[hit('a',.86),hit('a',.1)])),['a','x']);
  for(let i=0;i<3;i++)m.update(row,[hit('a',.1)],()=>true);
  assert.deepEqual(counted(m.zones.get(row)),['a']);
});
test('manual additions join matching observations without duplicating or replacing other cards',()=>{
  const m=new CardMemory();
  const [first,second]=correct(m,0,'a',2);
  m.update(row,[hit('a'),hit('b',.6)]);
  assert.deepEqual(counted(m.update(row,[hit('a'),hit('b',.6)])),['a','a','b']);
  assert.deepEqual(counted(correct(m,second.trackId,null)),['a','b']);
  assert.equal(m.zones.get(row)[0].trackId,first.trackId);
  correct(m,0,'c');
  for(let i=0;i<3;i++)m.update(row,[],()=>true,false,true);
  assert.deepEqual(m.zones.get(row),[]);
});
test('97% coverage retains both cards and real scores until three empty checks',()=>{
  const model=require('../game/game-model');
  for(const manual of [false,true]){
    const m=new CardMemory(),lower='donar-an-hindar-skellige',upper='hemdall-skellige';
    let state=model.blank();
    function scan(cards,empty=false){
      const tracks=m.update(row,cards,()=>empty);
      const entries=counted(tracks).map(cardId=>({cardId}));
      state=model.reduce(state,{type:'camera',updates:[{zoneId:row,entries}]});
      return model.view(state).scores.bottom;
    }
    scan([hit(lower)]);scan([hit(lower)]);
    const original=state.cards[0].id;
    if(manual)correct(m,m.zones.get(row)[0].trackId,lower);
    scan([hit(upper,.103)]);
    for(let i=0;i<10;i++)assert.equal(scan([hit(upper,.103)]),15);
    assert.equal(scan([hit(lower,.82),hit(upper,.103)]),15);
    assert.ok(state.cards.some(c=>c.id===original));
    assert.equal(scan([],true),15);assert.equal(scan([],true),15);assert.equal(scan([],true),0);
  }
});
test('pending artwork gets five fast observations including a miss, then backs off',()=>{
  for(const miss of [-1,0,1,2,3]){
    const gate=new ScanSchedule(),m=new CardMemory(),times=[],sample=new Uint8Array(100);
    gate.record(-3000,sample);sample.fill(180,0,12);
    for(let now=0;now<=6000;now+=200){
      if(!gate.due(now,sample))continue;
      gate.record(now,sample);
      const tracks=m.update(row,times.length===miss?[]:[hit('x',.1,'retail-art')]);
      gate.observe(tracks);
      times.push(now);
      if(counted(tracks).length)break;
    }
    assert.equal(times.length,miss<0?4:5);
    assert.ok(times.at(-1)<=1800,times);
  }
});
test('persistent ambiguous matches cannot force permanent fast scanning',()=>{
  const gate=new ScanSchedule(),sample=new Uint8Array(100);
  let requests=0;
  for(let now=0;now<=15000;now+=200){
    if(!gate.due(now,sample))continue;
    gate.record(now,sample);
    gate.observe([{history:Array(Math.min(requests+1,5)).fill('uncertain')}]);requests++;
  }
  assert.ok(requests<=12,requests);
});
test('one weak duplicate cannot steal later hits from a confirmed copy',()=>{
  const m=new CardMemory();
  m.update(row,[hit('a')]);
  const [original]=m.update(row,[hit('a'),{...hit('a',.12),inliers:7}]);
  for(let i=0;i<6;i++){
    const tracks=m.update(row,[hit('a',.12)]);
    assert.deepEqual(counted(tracks),['a']);
    assert.equal(tracks.find(t=>t.confirmed).trackId,original.trackId);
  }
});
test('quick follow-ups never shorten the three-check removal window',()=>{
  const m=new CardMemory();
  m.update(row,[hit('a')]);m.update(row,[hit('a')]);
  const scan=(now,empty)=>counted(m.update(row,[],()=>empty,false,false,now));
  for(const time of [0,400,800])assert.deepEqual(scan(time,true),['a']);
  assert.deepEqual(scan(1200,false),['a']);
  for(const time of [1600,2000,2400])assert.deepEqual(scan(time,true),['a']);
  assert.deepEqual(scan(2800,true),[]);
});
test('catch up only with a fresh frame and pending evidence',()=>{
  const gate=new ScanSchedule(),sample=new Uint8Array(100);
  gate.record(0,sample);
  assert.equal(gate.catchUp(430,400),false);
  gate.observe([{history:['a']}]);
  assert.equal(gate.catchUp(430,200),false);
  assert.equal(gate.catchUp(430,400),true);
  assert.equal(gate.catchUp(900,400),false);
  gate.record(430,sample);
  assert.equal(gate.catchUp(432,400),false);
  gate.reset();
  assert.equal(gate.catchUp(1000,900),false);
});
