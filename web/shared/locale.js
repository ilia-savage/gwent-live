((root) => {
  'use strict';
  const storageKey = 'gwent-ui-language';
  const translations = root.GwentTranslations || {};
  const supported = code => code === 'en' || Object.hasOwn(translations, code);
  let language = 'en';
  try {
    const saved = root.localStorage.getItem(storageKey);
    if (supported(saved)) language = saved;
  } catch {}
  const pack = translations[language] || {};
  const messages = pack.messages || {};
  const errors = pack.errors || {};
  const cards = pack.cards || {};
  const factions = pack.factions || {};
  const lookup = (table, key) => Object.hasOwn(table, key) ? table[key] : undefined;

  // English copy is also the fallback. Interpolate only after looking up a translation.
  function text(english, values = {}, context = '') {
    const key = context ? context + '|' + english : english;
    const template = lookup(messages, key) ?? english;
    return template.replace(/\{(\w+)\}/g, (token, name) =>
      Object.hasOwn(values, name) ? String(values[name]) : token);
  }

  const row = id => ({melee:text('close combat'), ranged:text('ranged'), siege:text('siege')})[id] || '';
  function zoneLabel(zone) {
    if (zone.label === 'Shared weather zone') return text(zone.label);
    const [side, kind, extra] = zone.id.split('-');
    const label = row(kind) || ({leader:text('leader'), weather:text('weather')})[kind];
    const player = side === 'top' ? text('Top') : text('Bottom');
    return label ? player + ' · ' + label + (extra === 'horn' ? text(' · horn') : '') : zone.label;
  }
  const playerName = name => ['Top player', 'Bottom player'].includes(name) ? text(name) : name;
  const faction = name => lookup(factions, name) ?? name;
  function searchKey(value) {
    const key = value.trim().toLowerCase().replace(/[’‘]/g, "'");
    return language === 'pl' ? key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l') : key;
  }
  const factionNames = ['Northern Realms', 'Nilfgaard', 'Scoia’tael', 'Monsters', 'Skellige', 'Neutral', 'Special'];
  function canonicalFaction(name) {
    const key = searchKey(name);
    return factionNames.find(value => searchKey(value) === key || searchKey(faction(value)) === key) || name;
  }
  function translation(card) {
    return lookup(cards, card.formRegistryId || card.registryId || card.cardId || card.id);
  }
  function cardName(card) {
    if (language === 'en' && card.nameEn) return card.nameEn;
    if (card._editedName ?? card._edited) return card.name;
    const labels = translation(card);
    return (card.registryId || card.cardId ? labels?.matchName : null) || labels?.name || card.name;
  }
  function cardDescription(card) {
    if (language === 'en' && card.descriptionEn !== undefined) return card.descriptionEn;
    if (card._editedDescription ?? card._edited) return card.description;
    return translation(card)?.description || card.description;
  }

  function hintTitle(hint) {
    if (hint.message === 'monsters') return text('Monsters · next round');
    if (hint.message === 'skellige') return text('Skellige · prepare round three');
    return cardName({cardId:hint.sourceCardId, name:hint.sourceName, _editedName:hint.sourceEditedName});
  }

  function hintText(hint){
    const selection=()=>hint.selection.map(card=>text('{name} ({power} strength, {row})',{name:cardName(card),power:card.power,row:row(card.row)})).join(', ');
    switch(hint.message||hint.ability){
      case 'scorch':return hint.targets?.length?text('Remove the listed cards from the board.'):text('There are no eligible targets for Scorch.');
      case 'spy':return text('Draw two cards from your deck. The Spy’s strength counts towards your opponent’s score.');
      case 'medic':return text('Return one non-Hero unit from your discard pile to the board and resolve its ability.');
      case 'medic-random':return text('Randomly choose one non-Hero unit from your discard pile, return it to the board, and resolve its ability.');
      case 'muster':return text('Find and play the matching Muster units from your deck and hand.');
      case 'decoy':return text('Swap Decoy with a non-Hero unit on your side of the board and take that unit into your hand.');
      case 'clear-weather':return text('Remove the weather cards from the board and discard Clear Weather.');
      case 'leader-select':return text('Choose a leader by its full name first.');
      case 'leader-cancelled':return text('The opposing leader has cancelled this ability.');
      case 'leader-used':return text('This leader’s ability has already been used.');
      case 'leader-opening-draw':return text('Draw one extra card from your deck at the start of the match.');
      case 'leader-weather-clear':return text('Remove all weather cards from the board.');
      case 'leader-horn':return text('Commander’s Horn is active in your {row} row.',{row:row(hint.row)});
      case 'leader-weather':return text('Play the corresponding weather card.');
      case 'cow-transform':return text('Cow transforms into a Bovine Defense Force unit (8 strength). You can leave the Cow card on the board.');
      case 'retail-cow-summon':return text('Discard Cow and play Bovine Defence Force (8 strength) from your side deck into close combat.');
      case 'kambi-transform':return text('Kambi summons Hemdall (11 strength). You can leave the Kambi card on the board.');
      case 'retail-kambi-summon':return text('Discard Kambi and play Hemdall (11 strength) from your side deck into close combat.');
      case 'berserker-transform':return text("Transformed Berserkers: {selection}. You can leave the physical cards on the board.",{selection:selection()});
      case 'monsters':return hint.selection?.length?text("Keep {selection} on the board for the next round. The game chose it at random. Discard your other units.",{selection:selection()}):text('There were no eligible non-Hero units for the Monsters ability.');
      case 'skellige':
        if(hint.incompleteGraveyard)return text('Randomly choose up to two non-Hero units from your discard pile for round three, including cards discarded after this round. Choose them physically because this match has an incomplete discard history.');
        return hint.selection?.length?text("Keep or return {selection} for round three. Retrieve any of those cards already in the discard pile. The game chose them at random.",{selection:selection()}):text('Your discard pile has no eligible non-Hero units to return in round three.');
      case 'northern-realms':return text('Draw one card from your deck for winning the round.');
      default:return hint.targets?.length?text('Remove the listed cards from the board.'):cardDescription({cardId:hint.sourceCardId,description:hint.text,_editedDescription:hint.sourceEditedDescription});
    }
  }

  const fieldPrefixes = Object.keys(errors).filter(key => key.endsWith(': '));
  function serverError(message) {
    if (typeof message !== 'string') return message;
    if (Object.hasOwn(errors, message)) return errors[message];
    const prefix = fieldPrefixes.find(key => message.startsWith(key));
    return prefix ? errors[prefix] + message.slice(prefix.length) : message;
  }

  function translateElements(scope) {
    for (const el of scope.querySelectorAll('[data-i18n]')) {
      el.textContent = text(el.textContent, {}, el.dataset.i18n);
    }
    for (const attr of ['aria-label', 'placeholder', 'title', 'alt']) {
      const marker = 'data-i18n-' + attr;
      for (const el of scope.querySelectorAll('[' + marker + ']')) {
        el.setAttribute(attr, text(el.getAttribute(attr), {}, el.getAttribute(marker)));
      }
    }
    for (const template of scope.querySelectorAll('template')) translateElements(template.content);
  }
  function applyPage(document) {
    document.documentElement.lang = language;
    translateElements(document);
    const manifest = document.querySelector('link[rel="manifest"]');
    if (manifest && pack.manifest) manifest.href = pack.manifest;
    const selector = document.querySelector('#ui-language');
    if (!selector) return;
    selector.replaceChildren();
    for (const [code, name] of [['en','English'], ...Object.entries(translations).map(([id, data]) => [id,data.name])]) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = name;
      selector.append(option);
    }
    selector.value = language;
    selector.addEventListener('change', () => {
      try { root.localStorage.setItem(storageKey, selector.value); }
      catch { selector.value = language; return; }
      root.location.reload();
    });
  }

  root.GwentLocale = {language, serverError, text, row, zoneLabel, playerName, faction, canonicalFaction,
    searchKey, cardName, cardDescription, hintTitle, hintText};
  if (root.document) applyPage(root.document);
})(globalThis);
