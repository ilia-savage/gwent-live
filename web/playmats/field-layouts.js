(function(root){
  'use strict';
  function defaultZones(){
    const zones=[];const add=(id,label,x,y,w,h)=>zones.push({id,label,x,y,w,h});
    const rows=[['top-siege','Top · siege',.04],['top-ranged','Top · ranged',.177],['top-melee','Top · close combat',.329],['bottom-melee','Bottom · close combat',.505],['bottom-ranged','Bottom · ranged',.657],['bottom-siege','Bottom · siege',.809]];
    rows.forEach(([id,label,y])=>{add(id,label,.292,y,.532,.137);add(id+'-horn',label+' · horn',.177,y,.104,.137);});
    add('top-leader','Top · leader',.035,.04,.112,.137);add('bottom-leader','Bottom · leader',.035,.809,.112,.137);
    ['top','bottom'].forEach((side)=>{const top=side==='top';add(side+'-weather',(top?'Top':'Bottom')+' · weather',.84,top?.329:.505,.12,.137);});
    return zones;
  }
  // Normalized slot coordinates measured on the retail rulebook's board diagram.
  function retailZones(){
    const rowPositions=[.044,.194,.344,.506,.656,.806];
    const zones=defaultZones().filter(zone=>!zone.id.endsWith('-leader')&&!zone.id.endsWith('-weather'));
    for(const [index,zone] of zones.entries()){
      const horn=zone.id.endsWith('-horn');
      Object.assign(zone,{x:horn ? .216 : .301,y:rowPositions[Math.floor(index/2)],w:horn ? .081 : .486,h:.15});
    }
    zones.push(
      {id:'top-leader',label:'Top · leader',x:.842,y:.041,w:.077,h:.151},
      {id:'bottom-leader',label:'Bottom · leader',x:.077,y:.805,w:.077,h:.153},
      {id:'top-weather',label:'Shared weather zone',x:.094,y:.392,w:.107,h:.215}
    );
    return zones;
  }
  // One 73 x 29 cm mat per side; the opponent mat is rotated 180 degrees.
  // Nominal slots measured against the publisher's flat product images.
  function pairedZones(){
    const result=[];
    const add=(side,kind,label,x,y,w,h)=>result.push({id:side+'-'+kind,label:(side==='top'?'Top':'Bottom')+' · '+label,x:side==='top'?1-x-w:x,y:side==='top'?(1-y-h)/2:.5+y/2,w,h:h/2});
    for(const side of ['top','bottom']){
      for(const [row,label,y] of [['melee','close combat',.023],['ranged','ranged',.345],['siege','siege',.666]]){
        add(side,row,label,.214,y,.573,.305);
        add(side,row+'-horn',label+' · horn',.123,y,.088,.305);
      }
      add(side,'leader','leader',.013,.666,.086,.305);
      add(side,'weather','weather',.013,.023,.086,.308);
    }
    return result;
  }
  const specs=[
    {id:'retail-2025',name:{en:'Gwent: The Legendary Card Game (2025)',ru:'Gwent: The Legendary Card Game (2025)'},geometry:'paper',aspect:591/438,markers:false,storageKey:'mat:retail-2025',referenceProfile:'en',accent:'#718366'},
  ];
  const products=[
    ['wood','Original Wood','Оригинальное дерево','gwent-playmat-original-wood','#9d7348'],
    ['geralt','Geralt','Геральт','gwent-geralt-playmat-1p','#c47a35'],
    ['ciri','Ciri','Цири','gwent-ciri-playmat-1p','#459e9a'],
    ['northern-realms','Northern Realms','Королевства Севера','gwent-playmat-northern-realms','#587fa7'],
    ['nilfgaard','Nilfgaard','Нильфгаард','gwent-playmat-nilfgaard','#b29849'],
    ['monsters','Monsters','Чудовища','gwent-playmat-skellige','#a75352'],
    ['scoiatael',"Scoia’tael",'Скоя’таэли','gwent-playmat-scoaitael','#5b9668'],
    ['skellige','Skellige','Скеллиге','gwent-playmat-monsters','#8d72aa']
  ];
  for(const [key,en,ru,slug,accent] of products)specs.push({id:'nlg-'+key,choice:'nlg-paired',name:{en:'No Loading Games · '+en+' (2 × 1P)',ru:'No Loading Games · '+ru+' (2 × 1P)'},geometry:'paired',aspect:73/58,markers:false,storageKey:'mat:nlg-'+key,referenceProfile:'en',accent,source:'https://www.noloadinggames.com/products/'+slug});
  specs.push({id:'nlg-paired',name:{en:'No Loading Games · two 1P mats',ru:'No Loading Games · два мата 1P'},geometry:'paired',aspect:73/58,markers:false,storageKey:'mat:nlg-paired',referenceProfile:'en',accent:'#9d7348'});
  specs.push({id:'classic',name:{en:'Russian Unofficial Layout',ru:'Русский неофициальный мат'},geometry:'classic',aspect:480/680,markers:true,storageKey:'mat',referenceProfile:'ru',accent:'#a84b45'});
  specs.push({id:'manual',name:{en:'Other board · vertical layout',ru:'Другое поле · вертикальная разметка'},geometry:'manual',aspect:480/680,markers:false,storageKey:'mat:manual',referenceProfile:null,accent:'#887762',templateOf:'classic'});
  specs.push({id:'manual-retail',name:{en:'Other board · shared weather',ru:'Другое поле · общая погода'},geometry:'paper',aspect:591/438,markers:false,storageKey:'mat:manual-retail',referenceProfile:null,accent:'#718366',templateOf:'retail-2025'});
  specs.push({id:'manual-paired',name:{en:'Other board · opposing halves',ru:'Другое поле · встречные половины'},geometry:'paired',aspect:73/58,markers:false,storageKey:'mat:manual-paired',referenceProfile:null,accent:'#9d7348',templateOf:'nlg-paired'});
  const byId=new Map(specs.map(spec=>[spec.id,spec]));
  function get(id){return {...(byId.get(id)||byId.get('classic'))};}
  // Keep a legacy mat's exact calibration identity under the shared display name.
  function list(selected){
    const active=byId.get(selected);
    return specs.filter(spec=>!spec.choice).map(spec=>
      spec.id===active?.choice ? {...active,name:spec.name} : {...spec}
    );
  }
  function zones(id){const spec=get(id);return spec.geometry==='paper'?retailZones():spec.geometry==='paired'?pairedZones():defaultZones();}
  const api={get,list,ids:()=>specs.map(spec=>spec.id),zones};
  root.GwentFieldLayouts=api;
  if(typeof module!=='undefined')module.exports=api;
})(globalThis);
