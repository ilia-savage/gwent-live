// Free-text compatibility for old custom cards without explicit rule metadata.
(function(root){
  'use strict';
  function leaderEffect(card){
    // Older custom leaders described their effects in Russian. Retain their
    // saved behavior until they can be migrated to explicit editor fields.
    const text=card.description||'';
    const row=/осад/i.test(text)?'siege':/дальнобойн/i.test(text)?'ranged':'melee';
    const discard=/отбо|сброс/i.test(text)?(/колод/i.test(text)&&/обоих|каждого/i.test(text)?'shuffle':'unknown'):undefined;
    const passive={discard,cancel:/Отменяет эффекты умения вражеского лидера/i.test(text),
      halfWeather:/половину боевой силы/i.test(text),doubleSpies:/удваивает силу всех карт шпионов/i.test(text)};
    if(/Отменяет все эффекты погодных/i.test(text))return {...passive,kind:'clear-weather'};
    if(/Удваивает силу всех ваших/i.test(text))return {...passive,kind:'horn',row};
    if(/Уничтожает сам/i.test(text))return {...passive,kind:'scorch',row};
    if(/Возьмите из вашей колоды (Ливень|Мглу|Мороз)/i.test(text)){
      return {...passive,kind:'weather',weather:/Ливень/i.test(text)?'rain':/Мглу/i.test(text)?'fog':'frost'};
    }
    return {...passive,kind:'physical'};
  }

  function weatherFor(card){if(card.type!=='weather')return [];if(Array.isArray(card.weather))return card.weather.filter(w=>['frost','fog','rain','clear'].includes(w));if(/ясн/i.test(card.name))return ['clear'];if(/шторм/i.test(card.name))return ['fog','rain'];if(/мороз|холод/i.test(card.name))return ['frost'];if(/мгла|туман/i.test(card.name))return ['fog'];if(/ливень/i.test(card.name))return ['rain'];return [];}
  function scorchRow(text){
    if (/осадн/i.test(text)) return 'siege';
    if (/дальнобойн/i.test(text)) return 'ranged';
    if (/рукопаш/i.test(text)) return 'melee';
    return null;
  }
  const api={leaderEffect,weatherFor,scorchRow,
    young:name=>/молод/i.test(name), decoy:name=>/чучело/i.test(name),
    cow:name=>/корова/i.test(name), scorch:name=>/казнь/i.test(name)};
  root.GwentLegacyRu=api;
  if(typeof module!=='undefined')module.exports=api;
})(globalThis);
