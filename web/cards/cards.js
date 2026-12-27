(()=>{'use strict';
const $=id=>document.getElementById(id),form=$('editor'),fields=$('fields');let doc=null,selected=null,draft=null,dirty=false,busy=false;
const {text:t,cardName,cardDescription,faction,canonicalFaction,searchKey}=globalThis.GwentLocale;
const packs=globalThis.GwentPacks;
const REFERENCE_LIMIT=32;
const english=t(false,true);
let displayedName='',displayedDescription='';
const abilityNames={spy:t('Шпион','Spy'),medic:t('Медик','Medic'),bond:t('Прочная связь','Tight Bond'),morale:t('Боевой дух','Morale Boost'),horn:t('Рог','Horn'),muster:t('Двойник / сбор','Muster'),scorch:t('Казнь','Scorch'),berserker:t('Берсерк','Berserker'),mardroeme:t('Мардрём','Mardroeme')},weatherNames={frost:t('Мороз','Biting Frost'),fog:t('Мгла','Impenetrable Fog'),rain:t('Ливень','Torrential Rain'),clear:t('Ясное небо','Clear Weather')};
for(const [id,items]of [['abilities',abilityNames],['weather',weatherNames]])for(const [value,name]of Object.entries(items)){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.name=id;input.value=value;label.append(input,document.createTextNode(name));$(id).append(label);}
for(const option of $('factions').options)option.value=faction(option.value);
function status(text,error=false){$('status').textContent=text;$('status').classList.toggle('error',error);}
const notices=new Map();let activeNotice=null;
function renderNotice(){
  if(!notices.has(activeNotice))activeNotice=notices.keys().next().value;
  const item=notices.get(activeNotice),host=$('cards-notice');host.hidden=!item;if(!item)return;
  host.dataset.tone=item.tone||'info';$('cards-notice-title').textContent=item.title;$('cards-notice-message').textContent=item.message;
  const button=$('cards-notice-action');button.hidden=!item.action;button.disabled=busy;button.textContent=item.label||'';
  const pending=$('cards-notice-pending');pending.hidden=notices.size<2;pending.textContent=t('Других уведомлений: ','More notifications: ')+(notices.size-1);
}
function notify(key,title,message,options={}){notices.set(key,{title,message,...options});if(!activeNotice||options.tone==='error')activeNotice=key;renderNotice();}
function dismissNotice(key){notices.delete(key);renderNotice();}
$('cards-notice-close').onclick=()=>dismissNotice(activeNotice);
$('cards-notice-action').onclick=async()=>{const item=notices.get(activeNotice);if(!busy&&item?.action)await item.action();};
const uploadTitle=t('Файлы карты','Card files'),saveLabel=t('Сохранить карту','Save card');
let notifiedRevision=null,lastIndexError=null;
const unsavedDialog=$('unsaved-dialog');let pendingDecision=null,decisionSaving=false;
function finishDecision(proceed){const resolve=pendingDecision;pendingDecision=null;unsavedDialog.close();if(resolve)resolve(proceed);}
function confirmEdits(mode='leave'){
  if(!dirty)return Promise.resolve(true);
  if(pendingDecision)return Promise.resolve(false);
  const exporting=mode==='export';
  $('unsaved-title').textContent=exporting?t('Сохранить карту перед экспортом?','Save the card before exporting?'):t('Сохранить изменения карты?','Save your card changes?');
  $('unsaved-description').textContent=exporting?t('ZIP содержит только сохранённые данные сервера. Можно сохранить карту перед экспортом или выгрузить прежнюю версию, оставив черновик открытым.','ZIP contains only saved server data. Save the card first, or export the saved version and keep your draft open.'):t('Характеристики или прикреплённые файлы карты изменены. Сохраните их перед продолжением или продолжите без сохранения.','The card details and media attachments have unsaved changes. Save them before continuing, or continue without saving.');
  $('unsaved-save').textContent=exporting?t('Сохранить и экспортировать','Save and export'):t('Сохранить и продолжить','Save and continue');
  $('unsaved-discard').textContent=exporting?t('Экспортировать сохранённое','Export saved data'):t('Продолжить без сохранения','Continue without saving');
  $('unsaved-stay').textContent=exporting?t('Отмена','Cancel'):t('Остаться','Stay here');
  $('unsaved-error').hidden=true;
  return new Promise(resolve=>{pendingDecision=resolve;unsavedDialog.showModal();});
}
$('unsaved-stay').onclick=()=>finishDecision(false);
$('unsaved-discard').onclick=()=>finishDecision(true);
unsavedDialog.addEventListener('cancel',event=>{event.preventDefault();if(!decisionSaving)finishDecision(false);});
unsavedDialog.addEventListener('close',()=>{if(pendingDecision&&!unsavedDialog.open)finishDecision(false);});
$('unsaved-save').onclick=async()=>{
  if(decisionSaving)return;
  if(!form.checkValidity()){finishDecision(false);form.reportValidity();return;}
  decisionSaving=true;for(const id of ['unsaved-save','unsaved-discard','unsaved-stay'])$(id).disabled=true;
  try{if(await saveCard())finishDecision(true);else{$('unsaved-error').textContent=$('status').textContent;$('unsaved-error').hidden=false;}}
  finally{decisionSaving=false;for(const id of ['unsaved-save','unsaved-discard','unsaved-stay'])$(id).disabled=false;}
};
document.addEventListener('click',async event=>{
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const link=event.target.closest?.('a[href]');
  if(!link||link.hasAttribute('download')||(link.target&&link.target!=='_self')||link.getAttribute('aria-current')==='page')return;
  const destination=new URL(link.href,location.href);
  if(!['http:','https:'].includes(destination.protocol)||destination.href===location.href||destination.origin===location.origin&&destination.pathname===location.pathname&&destination.search===location.search&&destination.hash)return;
  if(!dirty)return;
  event.preventDefault();
  if(busy)return;
  if(await confirmEdits()){dirty=false;location.assign(destination.href);}
});
function lock(value){busy=value;fields.disabled=value||!draft;for(const id of ['reference-pack','voice-pack','artwork-pack','catalog-pack','export-pack','export-kind'])$(id).disabled=value||!doc;for(const id of ['save','save-bottom','new','reload','retry-index','catalog-apply','catalog-cancel'])$(id).disabled=value;renderNotice();}
async function api(path,data){const response=await fetch(path,{cache:'no-store',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});const result=await response.json();if(!response.ok)throw Object.assign(new Error((globalThis.GwentLocale?.serverError?.(result.error) ?? result.error)||t('Ошибка сервера ','Server error ')+response.status),{status:response.status});return result;}
function index(info){
  if(!info)return;
  $('index-status').textContent=info.state==='building'?t('Эталоны пересобираются. Поиск может ненадолго приостановиться; счёт сохранён.','Rebuilding the index. Recognition may pause briefly. Your score is saved.'):info.state==='error'?t('Ошибка сборки эталонов: ','Could not build the recognition index: ')+info.error:t('Эталоны готовы · версия ','Recognition index ready · revision ')+info.revision;
  if(info.state==='error'){
    const key=JSON.stringify([info.revision,info.error]);
    if(key!==lastIndexError){lastIndexError=key;notify('index',t('Распознавание требует внимания','Recognition needs attention'),$('index-status').textContent,{tone:'error',label:t('Пересобрать распознавание','Rebuild index'),action:rebuildIndex});}
  }else{lastIndexError=null;dismissNotice('index');}
}
function registryConflict(revision){
  if(revision===doc.revision){dismissNotice('conflict');return;}
  status(t('Реестр изменён на другом устройстве. Перезагрузите список перед сохранением.','The catalog was updated on another device. Reload it before saving.'),true);
  if(notifiedRevision===revision)return;notifiedRevision=revision;
  notify('conflict',t('Реестр изменился','Catalog updated'),t('На другом устройстве сохранены изменения. Перезагрузите реестр перед сохранением. Если есть местные правки, сначала появится подтверждение — они не будут удалены автоматически.','Another device saved changes. Reload the catalog before saving. You will be asked before any local edits are discarded.'),{tone:'error',label:t('Перезагрузить реестр','Reload catalog'),action:()=> $('reload').onclick()});
}
async function rebuildIndex(){if(busy)return;lock(true);lastIndexError=null;try{const result=await api('/api/cards/reindex',{});index(result.index);}catch(error){status(error.message,true);notify('index',t('Не удалось пересобрать эталоны','Could not rebuild references'),error.message,{tone:'error',label:t('Повторить','Retry'),action:rebuildIndex});}finally{lock(false);}}

function fileUrl(path){return '/api/cards/file/'+path.split('/').map(encodeURIComponent).join('/');}
function visibleCards(){return globalThis.GwentCatalogView.filter(doc.cards,doc.referenceProfile,english?'en':'ru');}
function list(){if(!doc)return;const query=searchKey($('search').value);$('count').textContent=visibleCards().length;$('card-list').replaceChildren();for(const card of visibleCards().filter(c=>searchKey([c.name,cardName(c),c.faction,faction(c.faction)].join(' ')).includes(query))){const b=document.createElement('button');b.type='button';b.className='card-choice'+(selected===card.id?' active':'');b.textContent=cardName(card);const small=document.createElement('small');small.textContent=(faction(card.faction)||t('Без фракции','No faction'))+' · '+card.power;b.append(small);b.onclick=async()=>{if(busy||!await confirmEdits())return;select(doc.cards.find(c=>c.id===card.id)||card);};$('card-list').append(b);}}
const voiceLanguage=$('voice-edit-language');
voiceLanguage.value=t('ru','en');
const voiceField=()=>voiceLanguage.value==='en'?'englishVoices':'voices';
voiceLanguage.onchange=()=>{if(draft)media();};
function visibleReference(path){
  const profile=doc?.referenceProfile||'all',source=doc?.referenceProfiles?.[path]||'personal';
  return profile==='all'||source==='personal'||source===profile;
}
function media(){
  for(const [field,id,audio]of [['images','covers',false],['references','references',false],[voiceField(),'voices',true]]){
    const host=$(id);
    const paths=draft[field]??=[];
    host.replaceChildren();
    for(const [i,path]of paths.entries()){
      if(field==='references'&&!visibleReference(path))continue;
      const item=document.createElement('div');
      item.className=audio?'voice':'media-item';
      if(audio){
        const player=document.createElement('audio');
        player.controls=true;
        player.preload='none';
        player.src=fileUrl(path);
        item.append(player);
      }else{
        const img=document.createElement('img');
        img.src=fileUrl(path);
        img.alt=field==='images'?t('Обложка','Cover'):t('Эталон ','Reference ')+(i+1);
        img.loading='lazy';
        item.append(img);
      }
      const link=document.createElement('a');
      link.href=fileUrl(path);
      link.target='_blank';
      link.rel='noopener';
      link.textContent=path.split('/').at(-1);
      const remove=document.createElement('button');
      remove.type='button';
      remove.textContent=t('Отвязать','Detach');
      remove.onclick=()=>{
        paths.splice(i,1);
        dirty=true;
        media();
        status(t('Есть несохранённые изменения. Файл будет отвязан после сохранения.','Unsaved changes. Save the card to detach this file.'));
      };
      item.append(link,remove);
      host.append(item);
    }
  }
  const visible=draft.references.filter(visibleReference).length,total=draft.references.length;
  $('reference-count').textContent=visible+'/'+REFERENCE_LIMIT+(visible===total?'':t(' · всего сохранено: ',' · total saved: ')+total);
  $('voice-count').textContent=draft[voiceField()].length+'/30';
}
function select(card,isNew=false){dismissNotice('upload');selected=card.id;draft=structuredClone(card);draft.references||=[];draft.voices||=[];draft.images=(draft.images||[]).slice(0,1);dirty=isNew;fields.disabled=false;for(const name of ['id','name','faction','description','power','type','row'])form.elements.namedItem(name).value=draft[name]??(name==='row'?'melee':'');form.elements.namedItem('id').readOnly=!isNew;displayedName=cardName(draft)||'';displayedDescription=cardDescription(draft)||'';form.elements.namedItem('name').value=displayedName;form.elements.namedItem('description').value=displayedDescription;for(const name of ['hero','agile','recognitionEnabled'])form.elements.namedItem(name).checked=name==='hero'?!!(draft.hero||draft.ability==='hero'):draft[name]??(name==='recognitionEnabled');for(const input of document.querySelectorAll('input[name=abilities]'))input.checked=(draft.abilities||[]).includes(input.value)||draft.ability===input.value;let weather=draft.weather;if(!Array.isArray(weather)){const n=draft.name;weather=draft.type!=='weather'?[]:/ясн/i.test(n)?['clear']:/шторм/i.test(n)?['fog','rain']:/мороз|холод/i.test(n)?['frost']:/мгла|туман/i.test(n)?['fog']:/ливень/i.test(n)?['rain']:[];}for(const input of document.querySelectorAll('input[name=weather]'))input.checked=weather.includes(input.value);$('title').textContent=isNew?t('Новая карта','New card'):cardName(draft);const description=$('english-description');description.hidden=true;description.textContent='';form.elements.namedItem('faction').value=faction(draft.faction)||'';media();list();status(isNew?t('Заполните карту и сохраните.','Enter the card details and save.'):t('Правки ещё не сохранены.','Edits will be saved when you submit.'));}
async function load(){lock(true);try{doc=await api('/api/cards');dismissNotice('conflict');dismissNotice('save-error');index(doc.index);const available=visibleCards();const card=available.find(c=>c.id===selected)||available[0];if(card)select(card);list();status(t('Загружено с сервера · версия ','Loaded from server · revision ')+doc.revision);}catch(error){status(error.message,true);}finally{lock(false);}}
function readForm(){const next={...draft};for(const name of ['id','name','faction','description','type','row'])next[name]=form.elements.namedItem(name).value.trim();if(english){if(next.name!==displayedName)next.nameEn=next.name;if(next.description!==displayedDescription)next.descriptionEn=next.description;next.name=draft.name||next.name;next.description=draft.description||'';}next.faction=canonicalFaction(next.faction);next.power=Number(form.elements.namedItem('power').value);for(const name of ['hero','agile','recognitionEnabled'])next[name]=form.elements.namedItem(name).checked;for(const name of ['abilities','weather'])next[name]=[...document.querySelectorAll('input[name='+name+']:checked')].map(i=>i.value);return next;}
form.oninput=event=>{if(event.target===voiceLanguage||event.target.type==='file')return;dirty=true;status(t('Есть несохранённые изменения.','Unsaved changes.'));};
async function saveCard(){if(busy||!draft||!form.reportValidity())return false;const card=readForm();lock(true);try{doc=await api('/api/cards/save',{revision:doc.revision,card});select(doc.cards.find(c=>c.id===card.id));dirty=false;dismissNotice('conflict');dismissNotice('save-error');index(doc.index);status(t('Сохранено на сервере · версия ','Saved on server · revision ')+doc.revision+t('. Характеристики будут доступны в новой игре.','. Card stats take effect in the next match.'));return true;}catch(error){status(error.message,true);notify('save-error',t('Карта не сохранена','Card not saved'),error.message,{tone:'error',label:error.status===409?t('Перезагрузить реестр','Reload catalog'):t('Повторить сохранение','Retry save'),action:error.status===409?()=> $('reload').onclick():saveCard});return false;}finally{lock(false);}}
form.onsubmit=async event=>{event.preventDefault();await saveCard();};
async function upload(event,field,kind){
  const files=[...event.target.files];event.target.value='';if(!files.length||!draft||busy)return;
  const inputId=field==='images'?'cover-upload':field==='references'?'reference-upload':'voice-upload';
  const choose={tone:'error',label:t('Выбрать другие файлы','Choose other files'),action:()=>$(inputId).click()};
  const limit=kind==='audio'?30:REFERENCE_LIMIT;
  if(field!=='images'&&draft[field].length+files.length>limit){const message=t(`Лимит: ${limit}. Уже прикреплено: ${draft[field].length}, выбрано: ${files.length}. Выберите меньше файлов или отвяжите лишние и сохраните карту.`,`Limit: ${limit}. Already attached: ${draft[field].length}; selected: ${files.length}. Choose fewer files, or detach unused ones and save the card.`);status(message,true);notify('upload',uploadTitle,message,choose);return;}
  lock(true);let added=0;
  try{
    for(const file of files){
      if(file.size>12_000_000)throw new Error(file.name+t(': больше 12 МБ. Выберите файл меньшего размера.',': exceeds 12 MB. Choose a smaller file.'));
      if(!(kind==='audio'?/\.(mp3|wav)$/i:/\.(jpe?g|png|webp)$/i).test(file.name))throw new Error(file.name+(kind==='audio'?t(': нужны MP3 или WAV.',': use MP3 or WAV.'):t(': нужны JPG, PNG или WebP.',': use JPG, PNG or WebP.')));
      if(file.size<100)throw new Error(file.name+t(': файл слишком мал или пуст. Выберите исходный файл.',': the file is empty or too small. Choose the original file.'));
      status(t('Загрузка ','Uploading ')+file.name+'…');
      const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error(t('Не удалось прочитать файл','Could not read the file')));reader.readAsDataURL(file);});
      let result;try{result=await api('/api/cards/upload',{kind,name:file.name,data});}catch(error){if(error.status===400)throw new Error(file.name+t(': не удалось прочитать содержимое. Выберите корректный файл поддерживаемого формата.',': the file content could not be read. Choose a valid file in a supported format.'));throw error;}if(field==='images')draft.images=[result.path];else draft[field].push(result.path);dirty=true;added++;media();
    }
    const message=t('Загружено файлов: ','Uploaded files: ')+added+t('. Сохраните карту, чтобы прикрепить их.','. Save the card to attach them.');status(message);notify('upload',uploadTitle,message,{label:saveLabel,action:saveCard});
  }catch(error){const message=error.message+(added?t(` Загружено до ошибки: ${added}. Сохраните их, затем повторите оставшиеся.`,` Uploaded before the error: ${added}. Save them, then retry the remaining files.`):'');status(message,true);notify('upload',uploadTitle,message,added?{tone:'error',label:saveLabel,action:saveCard}:choose);}
  finally{lock(false);}
}

$('cover-upload').onchange=e=>upload(e,'images','image');$('reference-upload').onchange=e=>upload(e,'references','image');$('voice-upload').onchange=e=>upload(e,voiceField(),'audio');$('search').oninput=list;
for(const label of document.querySelectorAll('.catalog-transfers label.upload'))label.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();const input=label.querySelector('input');if(!input.disabled)input.click();}};
function transferStatus(message,error=false){$('transfer-status').textContent=message;$('transfer-status').classList.toggle('error',error);if(error)notify('transfer-error',t('Импорт и экспорт','Import and export'),message,{tone:'error'});else dismissNotice('transfer-error');}
let pendingCatalog=null;
function clearCatalogPreview(){pendingCatalog=null;$('catalog-preview').hidden=true;$('catalog-changes').replaceChildren();}
$('catalog-cancel').onclick=clearCatalogPreview;
$('export-kind').onchange=()=>{$('export-scope').textContent=$('export-kind').value==='catalog'?t('Все карты, характеристики, обложки, эталоны и реплики RU/EN. Все колоды, включая выключенные эталоны. Партия и настройка камеры не входят.','All cards, stats, covers, references and RU/EN voices, across every deck including disabled references. Match and camera setup are not included.'):t('Только медиа, без характеристик карт и партии. Эталоны — по выбранной колоде. При импорте свои ID должны уже существовать.','Media only, without card stats or match data. References follow the selected deck. Custom IDs must already exist when importing.');};
$('catalog-pack').onchange=async event=>{
  const file=event.target.files[0];event.target.value='';if(!file||busy||!doc)return;
  clearCatalogPreview();lock(true);transferStatus(t('Проверяю пакет реестра…','Checking catalog pack…'));
  try{
    const result=await packs.upload('catalog-preview',file),preview=result.preview;
    pendingCatalog={file,revision:preview.revision};
    $('catalog-preview-summary').textContent=t(`Новых карт: ${preview.new}. Обновлений: ${preview.updated}. Рубашек фракций: ${preview.backs}. Карты вне пакета сохранятся.`,`New cards: ${preview.new}. Updates: ${preview.updated}. Faction backs: ${preview.backs}. Cards outside the pack will be kept.`);
    const names={name:t('название','name'),nameEn:t('название EN','English name'),description:t('описание','description'),descriptionEn:t('описание EN','English description'),power:t('сила','strength'),type:t('тип','type'),row:t('ряд','row'),faction:t('фракция','faction'),hero:t('герой','hero'),agile:t('проворство','agile'),recognitionEnabled:t('распознавание','recognition'),abilities:t('способности','abilities'),weather:t('погода','weather'),images:t('обложка','cover'),references:t('эталоны','references'),voices:t('реплики RU','RU voices'),englishVoices:t('реплики EN','EN voices')};
    for(const card of preview.changes){const item=document.createElement('li');item.textContent=card.name+' · '+(card.new?t('новая карта','new card'):card.fields.map(key=>names[key]||key).join(', '));$('catalog-changes').append(item);}
    $('catalog-preview').hidden=false;transferStatus(preview.cards||preview.backs?t('Проверьте изменения и нажмите «Импортировать реестр».','Review changes, then choose Import catalog.'):t('Реестр уже содержит все данные из пакета.','The catalog already contains everything in this pack.'));
  }catch(error){transferStatus(error.message,true);}finally{lock(false);}
};
$('catalog-apply').onclick=async()=>{
  if(!pendingCatalog||busy)return;
  if(!await confirmEdits())return;
  lock(true);transferStatus(t('Импортирую реестр…','Importing catalog…'));
  try{
    doc=await packs.upload('catalog-pack?revision='+pendingCatalog.revision,pendingCatalog.file);
    const available=visibleCards(),card=available.find(c=>c.id===selected)||available[0];if(card)select(card);
    index(doc.index);clearCatalogPreview();transferStatus(t(`Реестр импортирован. Новых карт: ${doc.import.new}, обновлено: ${doc.import.updated}.`,`Catalog imported. New cards: ${doc.import.new}, updated: ${doc.import.updated}.`));
  }catch(error){clearCatalogPreview();transferStatus(error.message,true);}finally{lock(false);}
};
$('export-pack').onclick=async()=>{
  if(busy||!doc||!await confirmEdits('export'))return;lock(true);transferStatus(t('Готовлю ZIP…','Preparing ZIP…'));
  try{
    const kind=$('export-kind').value,response=await fetch('/api/cards/export?kind='+encodeURIComponent(kind),{cache:'no-store'});
    if(!response.ok){const result=await response.json().catch(()=>({}));throw new Error(result.errorCode==='empty'?t('Для этого экспорта пока нет файлов.','There are no files to export.'):result.errorCode==='size'?(kind==='catalog'?t('Полный пакет превышает лимит 512 МБ.','The full pack exceeds the 512 MB limit.'):t('Пакет слишком большой для повторного импорта. Экспортируйте другую колоду или язык.','The pack exceeds import limits. Export another deck or language.')):t('Не удалось экспортировать медиа. Проверьте наличие исходных файлов.','Could not export media. Check that the source files are available.'));}
    const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='gwent-'+kind+'.zip';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    transferStatus(t('ZIP готов. Если браузер спросит, разрешите скачивание.','ZIP ready. Allow the download if your browser asks.'));
  }catch(error){transferStatus(error.message,true);}finally{lock(false);}
};
async function importPack(event){
  const file=event.target.files[0];
  if(file)clearCatalogPreview();
  const kind=event.target.id,voice=kind==='voice-pack',artwork=kind==='artwork-pack';
  event.target.value='';
  if(!file||!doc||busy)return;
  if(!await confirmEdits())return;
  lock(true);
  transferStatus(artwork?t('Импортирую пробные изображения…','Importing artwork suggestions…'):voice?t('Импортирую пакет реплик…','Importing the voice pack…'):t('Импортирую пакет эталонов…','Importing the reference pack…'));
  try{
    doc=await packs.upload(kind,file);
    if(voice)voiceLanguage.value=doc.import.language;
    const available=visibleCards();const card=available.find(c=>c.id===selected)||available[0];
    if(card)select(card);
    index(doc.index);
    const {added,cards}=doc.import;
    const summary=artwork
      ?t(`Загружено пробных изображений: ${added} · карт: ${cards}. Поиск по ним доступен на экране камеры.`,`Loaded ${added} artwork images for ${cards} cards. Suggestions are available on the Camera page.`)
      :voice
      ?added?t(`Добавлено реплик: ${added} · карт обновлено: ${cards}.`,`Voice lines added: ${added} · cards updated: ${cards}.`)
        :t('Все реплики из пакета уже добавлены.','All voice lines from the pack are already attached.')
      :packs.referenceSummary(doc.import);
    transferStatus(summary);
  }catch(error){transferStatus(error.message,true);}
  finally{lock(false);}
}
$('reference-pack').onchange=importPack;
$('voice-pack').onchange=importPack;
$('artwork-pack').onchange=importPack;
$('new').onclick=async()=>{if(busy||!await confirmEdits())return;select({id:'custom-'+crypto.randomUUID(),name:'',faction:'Нейтралитет',power:0,type:'unit',row:'melee',description:'',abilities:[],weather:[],hero:false,agile:false,recognitionEnabled:false,images:[],references:[],voices:[]},true);form.elements.namedItem('name').focus();};
$('reload').onclick=async()=>{if(!busy&&await confirmEdits())await load();};$('retry-index').onclick=rebuildIndex;
addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue='';}});
setInterval(async()=>{if(!doc||busy||document.hidden)return;try{const summary=await api('/api/cards?summary=1');index(summary.index);if(summary.referenceProfile&&summary.referenceProfile!==doc.referenceProfile){doc.referenceProfile=summary.referenceProfile;if(draft&&!visibleCards().some(c=>c.id===draft.id)){if(!dirty&&visibleCards()[0])select(visibleCards()[0]);}list();if(draft)media();}registryConflict(summary.revision);}catch{}},5000);
void load();})();
