((root)=>{
  'use strict';
  const storageKey='gwent-ui-language';
  let language=root.GwentDesktop?'en':'ru';
  try{
    const saved=root.localStorage.getItem(storageKey);
    if(saved==='ru'||saved==='en')language=saved;
    else if(root.GwentDesktop){
      if(root.localStorage.getItem('gwent-chronicles-v1'))language='ru';
      root.localStorage.setItem(storageKey,language);
    }
  }catch{}
  const text=(ru,en)=>language==='en'?en:ru;
  const row=(id)=>({melee:text('рукопашный','close combat'),ranged:text('дальнобойный','ranged'),siege:text('осадный','siege')})[id]||'';
  function zoneLabel(zone){
    if(zone.label==='Общая зона погоды'||zone.label==='Shared weather zone')return text('Общая зона погоды','Shared weather zone');
    const [side,kind,extra]=zone.id.split('-');
    const label=row(kind)||({leader:text('лидер','leader'),weather:text('погода','weather')})[kind];
    const player=side==='top'?text('Верх','Top'):text('Низ','Bottom');
    return label?player+' · '+label+(extra==='horn'?text(' · рог',' · horn'):''):zone.label;
  }
  function playerName(name){
    if(name==='Верхний игрок'||name==='Top player')return text('Верхний игрок','Top player');
    if(name==='Нижний игрок'||name==='Bottom player')return text('Нижний игрок','Bottom player');
    return name;
  }

  const ids=root.GwentCardIds;
  const englishFactions=ids?.factions||{};
  function faction(name){
    const canonical=ids?.faction(name)??name;
    return language==='ru' ? Object.keys(englishFactions).find(k=>englishFactions[k]===canonical)||canonical : canonical;
  }
  const searchKey=value=>value.trim().toLowerCase().replace(/[’‘]/g,"'");
  function canonicalFaction(name){
    const key=searchKey(name);
    return Object.entries(englishFactions).find(([ru,en])=>searchKey(ru)===key||searchKey(en)===key)?.[1]||name;
  }
  function translation(card){
    const rawId=card.formRegistryId||card.registryId||card.cardId||card.id;
    const id=root.GwentCardIds?.canonical(rawId)||rawId;
    const catalog=ids?.[language];
    return catalog&&Object.hasOwn(catalog,id)?catalog[id]:null;
  }
  function cardName(card){
    if(language==='en' && card.nameEn)return card.nameEn;
    if(card._editedName??card._edited)return card.name;
    const labels=translation(card);
    return (card.registryId||card.cardId ? labels?.matchName : null)||labels?.name||card.name;
  }
  const cardDescription=card=>language==='en'&&card.descriptionEn!==undefined?card.descriptionEn:(card._editedDescription??card._edited)?card.description:translation(card)?.description||card.description;

  function hintTitle(hint){
    if(language==='ru'&&hint.message==='monsters')return 'Чудовища · следующий раунд';
    if(language==='ru'&&hint.message==='skellige')return 'Скеллиге · подготовка третьего раунда';
    if(hint.message==='monsters')return 'Monsters · next round';
    if(hint.message==='skellige')return 'Skellige · prepare round three';
    return cardName({cardId:hint.sourceCardId,name:hint.sourceName,_editedName:hint.sourceEditedName});
  }

  function russianHint(hint){
    const selection=()=>hint.selection.map(c=>cardName(c)+' ('+c.power+', '+row(c.row)+')').join(', ');
    switch(hint.message||hint.ability){
      case 'leader-opening-draw':return 'Возьмите одну дополнительную карту из своей колоды в начале партии.';
      case 'kambi-transform':return 'Камби призывает Хеймдалля (11). Физическую карту Камби можно оставить на мате.';
      case 'cow-transform':return 'Корова превращается в Приманенного беса (8). Физическую карту коровы можно оставить на мате.';
      case 'retail-kambi-summon':return 'Отправьте Камби в отбой и выложите Хеймдалля (11) из резервной колоды в рукопашный ряд.';
      case 'retail-cow-summon':return 'Отправьте Корову в отбой и выложите Приманенного беса (8) из резервной колоды в рукопашный ряд.';
      case 'spy':return 'Возьмите 2 карты из своей колоды. Сила шпиона засчитывается противнику.';
      case 'medic-random':return 'Выберите случайный обычный отряд из своего отбоя, верните его на поле и выполните его способность.';
      case 'medic':return 'Верните один обычный отряд (не героя) из своего отбоя на поле. Выполните его способность.';
      case 'clear-weather':return 'Уберите погодные карты с мата; ясное небо отправьте в отбой.';
      case 'leader-select':return 'Сначала выберите полное название лидера в поле «Лидер».';
      case 'leader-cancelled':return 'Способность отменена вражеским лидером.';
      case 'leader-used':return 'Способность этого лидера уже использована.';
      case 'leader-weather-clear':return 'Уберите все карты погоды с поля.';
      case 'leader-weather':return 'Выложите соответствующую карту погоды.';
      case 'northern-realms':return 'За победу возьмите одну карту из колоды.';
      case 'scorch':return hint.targets?.length?'Уберите перечисленные карты с поля.':'Подходящих целей для казни нет.';
      case 'leader-horn':return 'Эффект рога включён в '+row(hint.row)+' ряд.';
      case 'berserker-transform':return 'Берсерки превратились: '+selection()+'. Физические карты можно оставить на мате.';
      case 'monsters':return hint.selection?.length?'Оставьте на поле для следующего раунда: '+selection()+'. Выбран случайно; остальные отряды отправьте в отбой.':'На поле не было подходящих обычных отрядов для способности Чудовищ.';
      case 'skellige':
        if(hint.incompleteGraveyard)return 'Подготовьте к третьему раунду до двух случайных обычных отрядов из своего отбоя, включая отряды завершённого раунда. Герои и специальные карты не участвуют. История отбоя этой сохранённой партии неполная: выберите карты физически.';
        return hint.selection?.length?'Для третьего раунда оставьте или верните на поле: '+selection()+'. Если карта уже в отбое, достаньте её. Карты выбраны случайно; герои и специальные карты исключены.':'В вашем отбое нет подходящих обычных отрядов для возвращения в третьем раунде.';
      default:return cardDescription({cardId:hint.sourceCardId,description:hint.text,_editedDescription:hint.sourceEditedDescription});
    }
  }

  function hintText(hint){
    if(language==='ru')return russianHint(hint);
    const selection=()=>hint.selection.map(card=>`${cardName(card)} (${card.power} strength, ${row(card.row)})`).join(', ');
    switch(hint.message||hint.ability){
      case 'scorch':return hint.targets?.length?'Remove the listed cards from the board.':'There are no eligible targets for Scorch.';
      case 'spy':return 'Draw two cards from your deck. The Spy’s strength counts towards your opponent’s score.';
      case 'medic':return 'Return one non-Hero unit from your discard pile to the board and resolve its ability.';
      case 'medic-random':return 'Randomly choose one non-Hero unit from your discard pile, return it to the board, and resolve its ability.';
      case 'muster':return 'Find and play the matching Muster units from your deck and hand.';
      case 'decoy':return 'Swap Decoy with a non-Hero unit on your side of the board and take that unit into your hand.';
      case 'clear-weather':return 'Remove the weather cards from the board and discard Clear Weather.';
      case 'leader-select':return 'Choose a leader by its full name first.';
      case 'leader-cancelled':return 'The opposing leader has cancelled this ability.';
      case 'leader-used':return 'This leader’s ability has already been used.';
      case 'leader-opening-draw':return 'Draw one extra card from your deck at the start of the match.';
      case 'leader-weather-clear':return 'Remove all weather cards from the board.';
      case 'leader-horn':return `Commander’s Horn is active in your ${row(hint.row)} row.`;
      case 'leader-weather':return 'Play the corresponding weather card.';
      case 'cow-transform':return 'Cow transforms into a Bovine Defense Force unit (8 strength). You can leave the Cow card on the board.';
      case 'retail-cow-summon':return 'Discard Cow and play Bovine Defence Force (8 strength) from your side deck into close combat.';
      case 'kambi-transform':return 'Kambi summons Hemdall (11 strength). You can leave the Kambi card on the board.';
      case 'retail-kambi-summon':return 'Discard Kambi and play Hemdall (11 strength) from your side deck into close combat.';
      case 'berserker-transform':return `Transformed Berserkers: ${selection()}. You can leave the physical cards on the board.`;
      case 'monsters':return hint.selection?.length?`Keep ${selection()} on the board for the next round. The game chose it at random. Discard your other units.`:'There were no eligible non-Hero units for the Monsters ability.';
      case 'skellige':
        if(hint.incompleteGraveyard)return 'Randomly choose up to two non-Hero units from your discard pile for round three, including cards discarded after this round. Choose them physically because this match has an incomplete discard history.';
        return hint.selection?.length?`Keep or return ${selection()} for round three. Retrieve any of those cards already in the discard pile. The game chose them at random.`:'Your discard pile has no eligible non-Hero units to return in round three.';
      case 'northern-realms':return 'Draw one card from your deck for winning the round.';
      default:return hint.targets?.length?'Remove the listed cards from the board.':cardDescription({cardId:hint.sourceCardId,description:hint.text,_editedDescription:hint.sourceEditedDescription});
    }
  }

  function applyPage(document){
    document.documentElement.lang=language;
    if(language==='en')translateElements(document);
    const selector=document.querySelector('#ui-language');
    if(!selector)return;
    selector.value=language;
    selector.addEventListener('change',()=>{
      try{root.localStorage.setItem(storageKey,selector.value);}catch{selector.value=language;return;}
      root.location.reload();
    });
  }

  function translateElements(scope){
    const attributes=[['label','aria-label'],['placeholder','placeholder'],['title','title'],['alt','alt']];
    for(const element of scope.querySelectorAll('[data-en],[data-en-label],[data-en-placeholder],[data-en-title],[data-en-alt]')){
      if(element.hasAttribute('data-en'))element.textContent=element.dataset.en;
      for(const [key,name] of attributes){
        const value=element.getAttribute('data-en-'+key);
        if(value!==null)element.setAttribute(name,value);
      }
    }
    for(const template of scope.querySelectorAll('template'))translateElements(template.content);
  }

  const serverMessages = {
    "Could not decode audio": "Не удалось декодировать аудио",
    "Truncated WAV file": "WAV обрезан",
    "Unsupported WAV format. Use PCM WAV or MP3.": "Неподдерживаемый WAV; используйте PCM WAV или MP3",
    "Empty WAV file": "Пустой WAV",
    "Game engine unavailable": "Модуль игры недоступен",
    "Invalid command ID": "Некорректный ID команды",
    "Missing action": "Не задано действие",
    "Start a match on the Camera page first": "Сначала начните партию на экране камеры",
    "Mark all four corners of the mat": "Укажите четыре угла мата",
    "Invalid corners": "Некорректные углы",
    "Corners must run clockwise without crossing": "Углы должны идти по часовой стрелке и не пересекаться",
    "Unknown board layout": "Неизвестный профиль поля",
    "File size must be between 100 bytes and 12 MB": "Файл должен иметь размер от 100 байт до 12 МБ",
    "Use a JPG, PNG or WebP image": "Нужна фотография JPG/PNG/WebP",
    "Use a JPG, PNG or WebP image at least 80 pixels across and at most 30 megapixels": "Нужна фотография JPG/PNG/WebP от 80 px, не более 30 Мп",
    "Invalid file path": "Некорректный путь файла",
    "File unavailable or unsupported format": "Файл недоступен или имеет неподходящий формат",
    "File too large (12 MB maximum)": "Файл слишком большой (до 12 МБ)",
    "Invalid file data": "Некорректные данные файла",
    "Use a valid MP3 or WAV file": "Нужен корректный MP3 или WAV",
    "Missing card": "Не задана карта",
    "ID must contain 3 to 160 letters, digits, hyphens or underscores without spaces": "ID: 3–160 букв, цифр, дефисов; без пробелов",
    "Field too long: ": "Слишком длинное поле ",
    "Enter a name": "Укажите название",
    "Power must be an integer from 0 to 999": "Сила: целое число от 0 до 999",
    "Invalid field: ": "Некорректное поле ",
    "Invalid toggle: ": "Некорректный переключатель ",
    "Unknown ability": "Неизвестная способность",
    "Unknown weather": "Неизвестная погода",
    "Clear weather cannot be combined with other weather": "Ясное небо нельзя смешивать с другой погодой",
    "Too many files: ": "Слишком много файлов: ",
    "Add a reference photo or disable recognition": "Добавьте фото-эталон или выключите распознавание",
    "The catalog changed. Reload it before saving.": "Реестр уже изменён. Перезагрузите список перед сохранением.",
    "The catalog can contain up to 500 cards": "В реестре может быть до 500 карт",
    "Editor unavailable": "Редактор недоступен",
    "Open the editor from the game origin": "Откройте редактор по адресу игры",
    "JSON required": "Требуется JSON",
    "Request too large": "Слишком большой запрос",
    "Expected a JSON object": "Требуется JSON-объект",
    "Could not save the file on the server": "Не удалось сохранить файл на сервере",
    "Request must come from the game origin": "Запрос должен быть с адреса игры",
    "Command too large": "Слишком большая команда",
    "Game engine temporarily unavailable": "Модуль игры временно недоступен",
    "Frame too large": "Слишком большой кадр",
    "Recognizer busy. Try again in a second.": "Распознаватель занят; повторите через секунду",
    "Invalid frame": "Неверный кадр",
    "Invalid board reference": "Неверный эталон поля",
    "Invalid state: ": "Некорректное состояние: ",
    "State too large": "Слишком большое состояние",
    "Invalid discard pile": "Некорректный отбой",
    "Invalid audio observations": "Некорректные звуковые наблюдения",
    "Remove the indicated Scorch targets and confirm first": "Сначала уберите указанные карты казни и подтвердите действие",
    "Unknown player": "Неизвестный игрок",
    "Both players must pass first": "Сначала оба игрока должны пасовать",
    "Unknown field": "Неизвестное поле",
    "Unknown counter": "Неизвестный счётчик",
    "Card not found": "Карта не найдена",
    "Invalid catalog": "Некорректный реестр",
    "Too many zones": "Слишком много зон",
    "Too many cards": "Слишком много карт",
    "Too many audio zones": "Слишком много звуковых зон",
    "Unknown row": "Неизвестный ряд",
    "Unknown action": "Неизвестное действие"
  };
  const fieldPrefixes = Object.keys(serverMessages).filter(key => key.endsWith(': '));
  function serverError(message) {
    if (language !== 'ru' || typeof message !== 'string') return message;
    if (Object.hasOwn(serverMessages, message)) return serverMessages[message];
    const prefix = fieldPrefixes.find(key => message.startsWith(key));
    return prefix ? serverMessages[prefix] + message.slice(prefix.length) : message;
  }

  root.GwentLocale={serverError,text,row,zoneLabel,playerName,faction,canonicalFaction,searchKey,cardName,cardDescription,hintTitle,hintText};
  if(root.document)applyPage(root.document);
})(globalThis);
