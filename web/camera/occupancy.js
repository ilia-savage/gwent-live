(function(root){
  // Small RGB grid keeps comparison and translation search inexpensive on phones.
  function sample(image,w=96,h=136){const data=new Uint8Array(w*h*3);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const sums=[0,0,0];let count=0;const x0=Math.floor(x*image.width/w),x1=Math.max(x0+1,Math.floor((x+1)*image.width/w)),y0=Math.floor(y*image.height/h),y1=Math.max(y0+1,Math.floor((y+1)*image.height/h));for(let sy=y0;sy<y1;sy++)for(let sx=x0;sx<x1;sx++){const i=(sy*image.width+sx)*4;for(let c=0;c<3;c++)sums[c]+=image.data[i+c];count++;}for(let c=0;c<3;c++)data[(y*w+x)*3+c]=Math.round(sums[c]/count);}return {data,w,h};}
  function lighting(a,b,dx,dy){const values=[[],[],[]];for(let y=4;y<a.h-4;y+=4)for(let x=4;x<a.w-4;x+=4){const i=(y*a.w+x)*3,j=((y+dy)*b.w+x+dx)*3;for(let c=0;c<3;c++)values[c].push(b.data[j+c]-a.data[i+c]);}return values.map(v=>{v.sort((a,b)=>a-b);return v[Math.floor(v.length/2)]||0;});}
  function mapped(a,x,y,shift){const angle=(shift.angle||0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle),xx=x-a.w/2,yy=y-a.h/2;return {x:c*xx-s*yy+a.w/2+shift.dx,y:s*xx+c*yy+a.h/2+shift.dy};}
  function pixel(b,x,y,c){const x0=Math.floor(x),y0=Math.floor(y),fx=x-x0,fy=y-y0;if(x0<0||y0<0||x0+1>=b.w||y0+1>=b.h)return null;const i=(y0*b.w+x0)*3+c;return b.data[i]*(1-fx)*(1-fy)+b.data[i+3]*fx*(1-fy)+b.data[i+b.w*3]*(1-fx)*fy+b.data[i+b.w*3+3]*fx*fy;}
  function difference(a,b,x,y,dx,dy,offset=[0,0,0],angle=0){const p=mapped(a,x,y,{dx,dy,angle}),i=(y*a.w+x)*3;let sum=0;for(let c=0;c<3;c++){const value=pixel(b,p.x,p.y,c);if(value===null)return 255;sum+=Math.abs(a.data[i+c]-value+offset[c]);}return sum/3;}
  function align(a,b,enabled=true,previous=null,polygons=[]){
    const masks=polygons.map(p=>{const xs=p.map(q=>q[0]*a.w),ys=p.map(q=>q[1]*a.h);return {x0:Math.min(...xs)-1,x1:Math.max(...xs)+1,y0:Math.min(...ys)-1,y1:Math.max(...ys)+1};}).filter(m=>m.x1-m.x0<a.w*.25&&m.y1-m.y0<a.h*.3);
    const exclusion=new Uint8Array(a.w*a.h);for(const m of masks)for(let y=Math.max(0,Math.ceil(m.y0));y<=Math.min(a.h-1,Math.floor(m.y1));y++)exclusion.fill(1,y*a.w+Math.max(0,Math.ceil(m.x0)),y*a.w+Math.min(a.w,Math.floor(m.x1)+1));
    const covered=(x,y)=>exclusion[y*a.w+x]===1;let evaluations=0;
    const offset=lighting(a,b,0,0);let best={dx:0,dy:0,angle:0,error:Infinity,offset};
    function evaluate(dx,dy,angle){evaluations++;const values=[[],[],[]];for(let y=8;y<a.h-8;y+=9)for(let x=8;x<a.w-8;x+=9){if(covered(x,y))continue;const p=mapped(a,x,y,{dx,dy,angle});for(let c=0;c<3;c++)values[c].push(pixel(b,p.x,p.y,c)-a.data[(y*a.w+x)*3+c]);}const correction=values.map(v=>{v.sort((a,b)=>a-b);return v[Math.floor(v.length/2)]||0;});let sum=0,n=0;for(let y=7;y<a.h-7;y+=4)for(let x=7;x<a.w-7;x+=4){if(covered(x,y))continue;sum+=Math.min(30,difference(a,b,x,y,dx,dy,correction,angle));n++;}const error=(n>=100?sum/n:Infinity)+.02*(Math.abs(dx)+Math.abs(dy))+.015*Math.abs(angle);if(error<best.error)best={dx,dy,angle,error,offset:correction};}
    if(enabled){if(previous?.reliable)evaluate(previous.dx,previous.dy,previous.angle||0);if(best.error>=5){if(previous?.reliable){for(let angle=previous.angle-.5;angle<=previous.angle+.5;angle+=.25)for(let dy=previous.dy-1;dy<=previous.dy+1;dy+=.5)for(let dx=previous.dx-1;dx<=previous.dx+1;dx+=.5)evaluate(dx,dy,angle);}
      if(best.error>12){for(let angle=-3;angle<=3;angle+=1)for(let dy=-4;dy<=4;dy+=1)for(let dx=-4;dx<=4;dx+=1)evaluate(dx,dy,angle);}
      const coarse={...best};for(let angle=coarse.angle-.5;angle<=coarse.angle+.5;angle+=.25)for(let dy=coarse.dy-.5;dy<=coarse.dy+.5;dy+=.5)for(let dx=coarse.dx-.5;dx<=coarse.dx+.5;dx+=.5)evaluate(dx,dy,angle);}
    }else evaluate(0,0,0);
    let anchors=0,matched=0;const intensity=(x,y)=>(pixel(b,x,y,0)+pixel(b,x,y,1)+pixel(b,x,y,2))/3;
    for(let y=7;y<a.h-7;y+=2)for(let x=7;x<a.w-7;x+=2){if(covered(x,y))continue;const gray=(xx,yy)=>{const i=(yy*a.w+xx)*3;return (a.data[i]+a.data[i+1]+a.data[i+2])/3;},gx=gray(x+1,y)-gray(x-1,y),gy=gray(x,y+1)-gray(x,y-1),strength=Math.hypot(gx,gy);if(strength<14)continue;anchors++;const l=mapped(a,x-1,y,best),r=mapped(a,x+1,y,best),t=mapped(a,x,y-1,best),d=mapped(a,x,y+1,best),bx=intensity(r.x,r.y)-intensity(l.x,l.y),by=intensity(d.x,d.y)-intensity(t.x,t.y),other=Math.hypot(bx,by);if(other>strength*.3&&other<strength*3&&(gx*bx+gy*by)/Math.max(1,strength*other)>.65)matched++;}
    const agreement=anchors?matched/anchors:1;
    return {...best,agreement,evaluations,reliable:best.error<18&&(anchors<30||agreement>.42)&&Math.abs(best.dx)<4&&Math.abs(best.dy)<4&&Math.abs(best.angle)<3.5};
  }
  function zones(a,b,regions,shift,threshold=28){return regions.filter(z=>!/(?:gems|deck|discard)$/.test(z.id)).map(z=>{let changed=0,total=0;const padX=Math.min(z.w*.16,Math.max(1/a.w,z.w*.055)),padY=Math.min(z.h*.2,Math.max(1/a.h,z.h*.12));const x0=Math.max(7,Math.ceil((z.x+padX)*a.w)),x1=Math.min(a.w-7,Math.floor((z.x+z.w-padX)*a.w)),y0=Math.max(7,Math.ceil((z.y+padY)*a.h)),y1=Math.min(a.h-7,Math.floor((z.y+z.h-padY)*a.h));for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){if(difference(a,b,x,y,shift.dx,shift.dy,shift.offset,shift.angle)>threshold)changed++;total++;}return {id:z.id,label:z.label,ratio:total?changed/total:0};});}
  function transition(previous,ratio,now){const p=previous||{occupied:false,pending:null,since:now};const target=p.occupied?ratio>.035:ratio>.075;if(target===p.occupied)return {...p,pending:null,event:null};if(p.pending!==target)return {...p,pending:target,since:now,event:null};if(now-p.since<650)return {...p,event:null};return {occupied:target,pending:null,since:now,event:target?'appeared':'disappeared'};}
  function fingerprint(sample,shift){const values=[];for(let y=4;y<sample.h-4;y+=2)for(let x=4;x<sample.w-4;x+=2){const p=mapped(sample,x,y,shift);values.push(Math.round((pixel(sample,p.x,p.y,0)+pixel(sample,p.x,p.y,1)+pixel(sample,p.x,p.y,2))/3));}return Uint8Array.from(values);}
  class PoseRecovery {
    constructor(){this.reset();}
    reset(){this.previous=null;this.quietSince=null;}
    observe(sample,now){
      let changed=true;if(this.previous&&sample.w===this.previous.w&&sample.h===this.previous.h){const offset=lighting(this.previous,sample,0,0);let total=0,bad=0,sum=0;for(let y=5;y<sample.h-5;y+=2)for(let x=5;x<sample.w-5;x+=2){const i=(y*sample.w+x)*3;let value=0;for(let c=0;c<3;c++)value+=Math.abs(sample.data[i+c]-this.previous.data[i+c]-offset[c]);value/=3;bad+=value>18;sum+=value;total++;}changed=bad/Math.max(1,total)>.08||sum/Math.max(1,total)>10;}
      this.previous=sample;if(changed)this.quietSince=now;return this.quietSince!==null&&now-this.quietSince>=400;
    }
    decide(local,pose,corners,visible,quiet,now){
      const fresh=pose&&now>=pose.time&&now-pose.time<2800,absent=!!(fresh&&pose.state==='absent');
      const compatible=fresh&&pose.reliable&&pose.state==='found'&&pose.inliers>=18&&pose.corners?.length===4&&Math.max(...pose.corners.map((p,i)=>Math.hypot(p.x-corners[i].x,p.y-corners[i].y)))<.008;
      if(!visible||absent)return {reliable:false,absent,source:'blocked'};
      if(local.reliable&&local.source!=='vision')return {reliable:true,absent:false,source:'local'};
      return {reliable:!!(compatible&&quiet),absent:false,source:compatible&&quiet?'vision':'waiting'};
    }
  }
  class TrackingGuard {
    constructor(){this.state='setup';this.locked=false;this.badSince=null;this.goodSince=null;}
    arm(){this.state='checking';this.locked=false;this.badSince=null;this.goodSince=null;}
    lock(){this.locked=true;this.state='locked';return this.state;}
    update(reliable,now,absent=false){
      if(this.locked)return this.state='locked';
      if(this.state==='setup')return this.state;
      if(!reliable){this.goodSince=null;if(absent)this.badSince??=now;else this.badSince=null;this.state=this.badSince!==null&&now-this.badSince>=15000?'locked':'unstable';if(this.state==='locked')this.locked=true;}
      else{this.badSince=null;this.goodSince??=now;this.state=now-this.goodSince>=600?'ready':'checking';}
      return this.state;
    }
  }
  const api={sample,align,zones,transition,mapped,TrackingGuard,PoseRecovery,fingerprint,lighting};root.GwentOccupancy=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
