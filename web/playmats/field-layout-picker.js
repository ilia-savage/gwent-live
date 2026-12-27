(function(root){
  'use strict';
  const layouts=root.GwentFieldLayouts;
  const t=(ru,en)=>root.GwentLocale?.text(ru,en)||ru;
  const ns='http://www.w3.org/2000/svg';
  function svgNode(name,attributes,text){const node=document.createElementNS(ns,name);for(const [key,value] of Object.entries(attributes))node.setAttribute(key,String(value));if(text!==undefined)node.textContent=text;return node;}
  function draw(id){
    const spec=layouts.get(id),width=600,height=Math.round(width/spec.aspect);
    const svg=svgNode('svg',{viewBox:`0 0 ${width} ${height}`,width,height,role:'img','aria-label':t('Схема зон: ','Zone layout: ')+t(spec.name.ru,spec.name.en),class:'layout-preview-map'});
    svg.append(svgNode('rect',{width,height,rx:10,fill:'#2d1713'}));
    for(const [y,opacity] of [[0,.18],[height/2,.1]])svg.append(svgNode('rect',{x:0,y,width,height:height/2,fill:spec.accent,opacity}));
    svg.append(svgNode('path',{d:`M0 ${height/2}H${width}`,stroke:'#e6c78d','stroke-width':2,'stroke-dasharray':spec.geometry==='paired'?'8 6':'none'}));
    const rowName={melee:t('Рукопашный','Close combat'),ranged:t('Дальнобойный','Ranged'),siege:t('Осадный','Siege')};
    for(const zone of layouts.zones(id)){
      const x=zone.x*width,y=zone.y*height,w=zone.w*width,h=zone.h*height;
      const row=zone.id.split('-')[1],kind=zone.id.endsWith('-horn')?'horn':row;
      const unit=Object.hasOwn(rowName,kind);
      const label=unit?rowName[kind]:{horn:'H',leader:'L',weather:'W'}[kind];
      svg.append(svgNode('rect',{x,y,width:w,height:h,rx:3,fill:unit?spec.accent:'#160d0b','fill-opacity':unit?.4:.8,stroke:unit?'#e5c888':'#b59b73','stroke-width':1.5,'stroke-dasharray':spec.templateOf?'5 4':'none','data-zone-id':zone.id}));
      svg.append(svgNode('text',{x:x+w/2,y:y+h/2,'text-anchor':'middle','dominant-baseline':'middle',fill:'#fff0cd','font-size':unit?18:16,'font-family':'system-ui,sans-serif'},label));
    }
    return svg;
  }
  function attach(select,selected=select.value){
    const figure=document.createElement('figure');figure.className='layout-preview';
    const name=document.createElement('strong'),note=document.createElement('p'),legend=document.createElement('small'),caption=document.createElement('figcaption');
    caption.append(name,note,legend);figure.append(caption);
    select.closest('label').after(figure);
    function selectLayout(id){
      const selected=layouts.get(id);
      const options=layouts.list(selected.id).map(spec=>{
        const option=document.createElement('option');
        option.value=spec.id;
        option.textContent=t(spec.name.ru,spec.name.en);
        return option;
      });
      select.replaceChildren(...options);
      select.value=selected.id;
      update();
    }
    function update(){
      const spec=layouts.get(select.value);
      figure.dataset.layout=spec.id;
      figure.querySelector('svg')?.remove();figure.prepend(draw(spec.id));
      name.textContent=select.selectedOptions[0].textContent;
      note.textContent=spec.templateOf
        ?t('Начальная схема для своего поля. Изменяйте зоны на странице камеры — правки сохраняются на этом устройстве отдельно для каждого шаблона.','Starting layout for your board. Adjust zones on Camera; edits are saved on this device separately for each template.')
        :spec.geometry==='paired'
        ?t('Уложите два мата 1P вплотную, навстречу друг другу. Верхний мат разверните на 180°. Можно сочетать разные оформления этой серии.','Place two 1P mats edge to edge, facing each other. Rotate the upper mat 180°. Designs from this series can be mixed.')
        :spec.geometry==='manual'?t('Начальная схема для ручной разметки. Подстройте зоны под своё поле на странице камеры.','Starting template for manual setup. Adjust the zones to your board on the Camera page.')
        :t('Схема игровых зон. Перед распознаванием отметьте четыре угла и проверьте границы на камере.','Zone diagram. Mark the four corners and check the boundaries on Camera before recognition.');
      legend.textContent=t('H — рог · L — лидер · W — погода','H — Horn · L — Leader · W — Weather');
    }
    select.addEventListener('change',update);
    selectLayout(selected);
    return {element:figure,selectLayout};
  }
  root.GwentLayoutPicker={attach};
})(globalThis);
