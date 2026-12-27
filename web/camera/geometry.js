(function(root){
  function validCorners(p,allowOutside=false){
    if(!Array.isArray(p)||p.length!==4||p.some(q=>!Number.isFinite(q.x)||!Number.isFinite(q.y)||q.x<(allowOutside?-4:0)||q.x>(allowOutside?5:1)||q.y<(allowOutside?-4:0)||q.y>(allowOutside?5:1)))return false;
    const cross=p.map((a,i)=>{const b=p[(i+1)%4],c=p[(i+2)%4];return (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);});
    const area=Math.abs(p.reduce((s,a,i)=>s+a.x*p[(i+1)%4].y-a.y*p[(i+1)%4].x,0))/2;
    return area>.01&&cross.every(v=>v>0);
  }
  function transform(p,allowOutside=false){
    if(!validCorners(p,allowOutside))throw new Error(globalThis.GwentLocale?.serverError('Corners must run clockwise without crossing') ?? 'Corners must run clockwise without crossing');
    const [a,b,c,d]=p,dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x,dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y;
    const det=dx1*dy2-dx2*dy1;
    const g=Math.abs(det)<1e-12?0:(dx3*dy2-dx2*dy3)/det,h=Math.abs(det)<1e-12?0:(dx1*dy3-dx3*dy1)/det;
    return (u,v)=>{const z=g*u+h*v+1;return {x:((b.x-a.x+g*b.x)*u+(d.x-a.x+h*d.x)*v+a.x)/z,y:((b.y-a.y+g*b.y)*u+(d.y-a.y+h*d.y)*v+a.y)/z};};
  }
  const layouts=typeof module!=='undefined'?require('../playmats/field-layouts'):root.GwentFieldLayouts;
  const defaultZones=()=>layouts.zones('classic');
  const fieldLayouts=Object.fromEntries(layouts.ids().map(id=>{const spec=layouts.get(id);return [id,{...spec,zones:()=>layouts.zones(id)}];}));
  function fieldLayout(id){return Object.hasOwn(fieldLayouts,id)?fieldLayouts[id]:fieldLayouts.classic;}
  function fieldSize(layout,longEdge){
    const {aspect}=layout;
    return aspect>=1?{width:longEdge,height:Math.round(longEdge/aspect)}:{width:Math.round(longEdge*aspect),height:longEdge};
  }
  function refine(image,zones){
    const {width:w,height:h,data}=image,gray=new Float32Array(w*h);for(let i=0;i<gray.length;i++)gray[i]=(data[i*4]+data[i*4+1]+data[i*4+2])/3;
    function edge(axis,target,start,end){const size=axis==='x'?w:h,other=axis==='x'?h:w,center=Math.round(target*size),radius=Math.round(size*.025),scores=[];
      for(let p=Math.max(3,center-radius);p<=Math.min(size-4,center+radius);p++){const responses=[];for(let q=Math.max(2,Math.round(start*other));q<Math.min(other-2,Math.round(end*other));q+=2){const i=axis==='x'?q*w+p:p*w+q,step=axis==='x'?1:w;responses.push(Math.abs(gray[i+2*step]-gray[i-2*step]));}responses.sort((a,b)=>a-b);const middle=responses.slice(Math.floor(responses.length*.2),Math.ceil(responses.length*.8));const strength=middle.reduce((s,v)=>s+v,0)/Math.max(1,middle.length);scores.push({p,score:strength*(1-.22*Math.abs(p-center)/Math.max(1,radius))});}
      const mean=scores.reduce((s,v)=>s+v.score,0)/Math.max(1,scores.length),best=scores.reduce((a,b)=>b.score>a.score?b:a,{p:center,score:0});return best.score>Math.max(6,mean*1.35)?{value:best.p/size,found:true}:{value:target,found:false};
    }
    let found=0;zones=repairRows(zones.filter(cameraZone)).zones;const anchors=defaultZones();const result=zones.map(z=>{const left=edge('x',z.x,z.y+.015,z.y+z.h-.015),right=edge('x',z.x+z.w,z.y+.015,z.y+z.h-.015),top=edge('y',z.y,z.x+.015,z.x+z.w-.015),bottom=edge('y',z.y+z.h,z.x+.015,z.x+z.w-.015);if(![left,right,top,bottom].some(v=>v.found))return {...z};const x=left.value+.004,y=top.value+.004,r=right.value-.004,b=bottom.value-.004,anchor=anchors.find(a=>a.id===z.id);if(r-x<.03||b-y<.11||b-y>.18||anchor&&(Math.abs(y-anchor.y)>.035||Math.abs(b-anchor.y-anchor.h)>.035))return {...z};found+=[left,right,top,bottom].filter(v=>v.found).length;return {...z,x:left.found?x:z.x,y:top.found?y:z.y,w:(right.found?r:z.x+z.w)-(left.found?x:z.x),h:(bottom.found?b:z.y+z.h)-(top.found?y:z.y)};});
    // A printed grid has shared columns and row boundaries: agree across slots,
    // rather than allowing every rectangle to follow a different ornament or fold.
    if(found===0)return {zones:result,found};
    const groups=new Map();for(let i=0;i<zones.length;i++)for(const side of ['x','r','y','b']){const z=zones[i],value=side==='r'?z.x+z.w:side==='b'?z.y+z.h:z[side],key=side+value.toFixed(4);if(!groups.has(key))groups.set(key,[]);groups.get(key).push({i,side});}
    const bounds=result.map(z=>({x:z.x,y:z.y,r:z.x+z.w,b:z.y+z.h}));for(const entries of groups.values()){if(entries.length<2)continue;const values=entries.map(e=>bounds[e.i][e.side]).sort((a,b)=>a-b),mid=Math.floor(values.length/2),median=values.length%2?values[mid]:(values[mid-1]+values[mid])/2;for(const e of entries)bounds[e.i][e.side]=median;}
    result.forEach((z,i)=>{const b=bounds[i];if(b.r-b.x>.03&&b.b-b.y>.03)Object.assign(z,{x:b.x,y:b.y,w:b.r-b.x,h:b.b-b.y});});return {zones:result,found};
  }
  function repairRows(input){
    const zones=input.map(z=>({...z})),rows=zones.filter(z=>/^(top|bottom)-(melee|ranged|siege)$/.test(z.id)),heights=rows.map(z=>z.h).sort((a,b)=>a-b),height=heights[Math.floor(heights.length/2)]||.137;let changed=false;
    for(const row of rows){if(row.h>=Math.max(.11,height*.75)&&row.h<=.185)continue;const template=defaultZones().find(z=>z.id===row.id);row.h=Math.min(.17,Math.max(.125,height));if(Math.abs(row.y-template.y)>.045)row.y=template.y;const next=rows.filter(z=>z.y>row.y+.05).sort((a,b)=>a.y-b.y)[0];if(next)row.h=Math.min(row.h,next.y-row.y-.008);changed=true;const group=[row.id+'-horn',row.id==='top-melee'?'top-weather':row.id==='top-ranged'?'top-discard':row.id==='top-siege'?'top-deck':row.id==='bottom-melee'?'bottom-weather':row.id==='bottom-ranged'?'bottom-discard':'bottom-deck'];for(const z of zones)if(group.includes(z.id))Object.assign(z,{y:row.y,h:row.h});}
    return {zones,changed};
  }
  function cameraZone(z){return !/(?:gems|deck|discard)$/.test(z.id);}
  function detectionZone(z){const x=Math.max(0,z.x-.005),y=Math.max(0,z.y-.004);return {...z,x,y,w:Math.min(1,z.x+z.w+.005)-x,h:Math.min(1,z.y+z.h+.004)-y};}
  function zoneHandle(z,p,width,height){
    const corners=[[z.x,z.y,'nw'],[z.x+z.w,z.y,'ne'],[z.x,z.y+z.h,'sw'],[z.x+z.w,z.y+z.h,'se']];
    let handle=null,nearest=22;
    for(const [x,y,name] of corners){
      const distance=Math.hypot((x-p.x)*width,(y-p.y)*height);
      if(distance<nearest){nearest=distance;handle=name;}
    }
    if(handle)return handle;
    if(p.x>=z.x&&p.x<=z.x+z.w&&p.y>=z.y&&p.y<=z.y+z.h)return 'move';
    return null;
  }
  function dragZone(z,handle,dx,dy){
    const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
    if(handle==='move')return {x:clamp(z.x+dx,0,1-z.w),y:clamp(z.y+dy,0,1-z.h),w:z.w,h:z.h};
    const right=z.x+z.w,bottom=z.y+z.h;
    const x=handle.endsWith('w')?clamp(z.x+dx,0,right-.01):z.x;
    const y=handle.startsWith('n')?clamp(z.y+dy,0,bottom-.01):z.y;
    const r=handle.endsWith('e')?clamp(right+dx,z.x+.01,1):right;
    const b=handle.startsWith('s')?clamp(bottom+dy,z.y+.01,1):bottom;
    return {x,y,w:r-x,h:b-y};
  }
  function playableVisible(corners,zones){if(!validCorners(corners,true)||!zones.length)return false;const project=transform(corners,true);return zones.filter(cameraZone).every(z=>[[z.x,z.y],[z.x+z.w,z.y],[z.x+z.w,z.y+z.h],[z.x,z.y+z.h]].every(([x,y])=>{const p=project(x,y);return Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=-.002&&p.x<=1.002&&p.y>=-.002&&p.y<=1.002;}));}
  function poseCorrection(prior,next,localReliable,ready){const movement=Math.max(...next.map((p,i)=>Math.hypot(p.x-prior[i].x,p.y-prior[i].y))),apply=movement>.015||!localReliable&&movement>.004;return {apply,movement,reset:apply&&(!ready||movement>.015),settleMs:250};}
  function rotateCorners(points,turns=1){const count=((turns%4)+4)%4;return points.map((_,i)=>({...points[(i+4-count)%4]}));}
  function markerZones(bounds){const zones=defaultZones();if(!Array.isArray(bounds)||bounds.length!==6||bounds.some((b,i)=>!Number.isFinite(b.y)||!Number.isFinite(b.h)||b.y<0||b.y+b.h>1||b.h<.1||b.h>.19||i>0&&b.y<bounds[i-1].y+bounds[i-1].h-.005))return zones;const ids=['top-siege','top-ranged','top-melee','bottom-melee','bottom-ranged','bottom-siege'];for(const zone of zones){let i=ids.findIndex(id=>zone.id===id||zone.id===id+'-horn');if(zone.id==='top-leader')i=0;if(zone.id==='bottom-leader')i=5;if(zone.id==='top-weather')i=2;if(zone.id==='bottom-weather')i=3;if(i>=0)Object.assign(zone,bounds[i]);}return zones;}
  const api={validCorners,transform,defaultZones,fieldLayout,fieldSize,refine,repairRows,cameraZone,detectionZone,zoneHandle,dragZone,playableVisible,poseCorrection,rotateCorners,markerZones};root.GwentGeometry=api;root.GwentZoneRefinement={refine};if(typeof module!=='undefined')module.exports=api;
})(globalThis);
