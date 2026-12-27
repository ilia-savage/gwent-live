(function (root) {
  "use strict";

  /**
   * Pure Witcher 3 scoring rules. The UI and any future camera service can use
   * this same small, testable module instead of reimplementing score maths.
   */
  function isHero(card) { return card.hero || card.ability === "hero"; }
  function has(card, ability) { return card.ability===ability || (card.abilities||[]).includes(ability); }
  function transformed(card,cards,options){if(!has(card,'berserker')||!(card.transformed||options.mardroeme||cards.some(c=>has(c,'mardroeme'))))return card;const young=isYoung(card);return {...card,power:young?8:14,name:young?'Transformed Young Vildkaarl':'Transformed Vildkaarl',ability:young?'bond':'morale',abilities:[young?'bond':'morale']};}

  function scoreCard(card, rowCards, options={}) {
    if (isHero(card)) return card.power;
    if(card.type==='special'||card.type==='weather'||card.type==='leader')return 0;
    card=transformed(card,rowCards,options);
    rowCards=rowCards.map(c=>transformed(c,rowCards,options));
    const sameBondCards = rowCards.filter((other) =>
      has(other,'bond') && other.name.trim().toLowerCase() === card.name.trim().toLowerCase()
    ).length;
    const weatherPower = options.halfWeather === 'floor' ? Math.floor(card.power / 2) :
      options.halfWeather ? Math.ceil(card.power / 2) : 1;
    let value = options.weathered ? weatherPower : card.power;
    if (has(card,'spy')&&options.doubleSpies)value*=2;
    if (has(card,'bond') && sameBondCards > 1) value *= sameBondCards;
    value+=rowCards.filter(other=>has(other,'morale')&&other.id!==card.id).length;
    if (options.horn||rowCards.some(other=>has(other,'horn')&&other.id!==card.id)) value *= 2;
    return value;
  }

  function scoreRow(cards, options) {
    const values = cards.map((card) => ({ id: card.id, value: scoreCard(card, cards, options) }));
    return { total: values.reduce((total, entry) => total + entry.value, 0), values };
  }

  const physicalLeader={kind:'physical'};
  const leaderEffects={
    'emhyr-var-emreis-invader-of-the-north-nilfgaard':physicalLeader,
    'emhyr-var-emreis-his-imperial-majesty-nilfgaard':{kind:'weather',weather:'rain'},
    'emhyr-var-emreis-the-emperor-of-nilfgaard-nilfgaard':physicalLeader,
    'emhyr-var-emreis-the-white-flame-nilfgaard':{kind:'physical',cancel:true},
    'emhyr-var-emreis-the-relentless-nilfgaard':{kind:'physical',discard:'unknown'},
    'foltest-lord-commander-of-the-north-northern-realms':{kind:'clear-weather'},
    'foltest-son-of-medell-northern-realms':{kind:'scorch',row:'ranged'},
    'foltest-the-steel-forged-northern-realms':{kind:'scorch',row:'siege'},
    'foltest-the-siegemaster-northern-realms':{kind:'horn',row:'siege'},
    'foltest-king-of-temeria-northern-realms':{kind:'weather',weather:'fog'},
    'francesca-findabair-daisy-of-the-valley-scoiatael':physicalLeader,
    'francesca-findabair-the-beautiful-scoiatael':{kind:'horn',row:'ranged'},
    'francesca-findabair-queen-of-dol-blathanna-scoiatael':{kind:'scorch',row:'melee'},
    'francesca-findabair-hope-of-the-aen-seidhe-scoiatael':physicalLeader,
    'francesca-findabair-pureblood-elf-scoiatael':{kind:'weather',weather:'frost'},
    'eredin-bringer-of-death-monsters':{kind:'physical',discard:'unknown'},
    'eredin-commander-of-the-red-riders-monsters':{kind:'horn',row:'melee'},
    'eredin-king-of-the-wild-hunt-monsters':physicalLeader,
    'eredin-destroyer-of-worlds-monsters':{kind:'physical',discard:'unknown'},
    'eredin-the-treacherous-monsters':{kind:'physical',passive:true,doubleSpies:true},
    'king-bran-skellige':{kind:'physical',halfWeather:true},
    'crach-an-craite-skellige':{kind:'physical',discard:'shuffle'},
    'retail-2025-arnjolf':physicalLeader,
    'retail-2025-eist':physicalLeader,
    'retail-2025-harald':physicalLeader,
    'retail-2025-emhyr-relentless':{kind:'physical',discard:'unknown'},
    'retail-2025-emhyr-invader':{kind:'physical',passive:true,randomMedic:true},
    'retail-2025-emhyr-white-flame':{kind:'physical',passive:true,cancel:true},
    'retail-2025-eredin-treacherous':{kind:'physical',passive:true,doubleSpies:true},
    'retail-2025-king-bran':{kind:'physical',passive:true,halfWeather:'floor'},
    'retail-2025-francesca-daisy':{kind:'physical',passive:true,openingDraw:true}
  };
  function leaderEffect(card){
    if(!card)return physicalLeader;
    if(!(card._editedDescription??card._edited)&&Object.hasOwn(leaderEffects,card.id))return leaderEffects[card.id];
    return legacy.leaderEffect(card);
  }

  const legacy=typeof module!=='undefined'?require('./legacy-ru'):root.GwentLegacyRu;
  const identity=card=>card.registryId||card.cardId||card.id;
  // Older manual cards may have no catalog identity.
  function matches(card, id, fallback){
    const key=identity(card);
    if(key===id)return true;
    if(key && Object.hasOwn(cardIds.en,key))return false;
    return fallback(card.name||'');
  }
  const cardIds=typeof module!=='undefined'?require('./card-ids'):root.GwentCardIds;
  const isYoung=card=>matches(card,'young-berserker-skellige',name=>/young berserker/i.test(name)||legacy.young(name));
  const isDecoy=card=>has(card,'decoy')||matches(card,'decoy-neutral',name=>/^decoy$/i.test(name)||legacy.decoy(name));
  const isCow=card=>identity(card)==='retail-2025-cow'||matches(card,'cow-neutral',name=>/^cow$/i.test(name)||legacy.cow(name));
  const isScorch=card=>matches(card,'scorch-neutral',name=>/^scorch$/i.test(name)||legacy.scorch(name));
  function scorchRow(card){
    if(card.type!=='unit')return null;
    if(card.scorchRow && !card._editedDescription)return card.scorchRow;
    // Older pinned catalogs and custom cards may only have a description.
    const text=card.description||'';
    if(/siege/i.test(text))return 'siege';
    if(/ranged/i.test(text))return 'ranged';
    if(/close combat|melee/i.test(text))return 'melee';
    return legacy.scorchRow(text);
  }
  function weatherFor(card){
    if(card.type!=='weather')return [];
    if(Array.isArray(card.weather))return card.weather.filter(w=>['frost','fog','rain','clear'].includes(w));
    const byName={'clear weather':['clear'],'skellige storm':['fog','rain'],'biting frost':['frost'],'impenetrable fog':['fog'],'torrential rain':['rain']};
    const key=String(card.name).toLowerCase();
    return Object.hasOwn(byName,key)?byName[key]:legacy.weatherFor(card);
  }
  function scorchTargets(cards,optionsFor,player=null,row=null){const eligible=cards.filter(c=>!isHero(c)&&(!player||c.player===player)&&(!row||c.row===row)&&(!c.type||c.type==='unit'));if(row&&cards.filter(c=>c.player===player&&c.row===row).reduce((s,c)=>s+scoreCard(c,cards.filter(o=>o.player===c.player&&o.row===c.row),optionsFor(c)),0)<10)return [];const values=eligible.map(c=>({id:c.id,power:scoreCard(c,cards.filter(o=>o.player===c.player&&o.row===c.row),optionsFor(c))})),max=Math.max(0,...values.map(c=>c.power));return max>0?values.filter(c=>c.power===max).map(c=>c.id):[];}
  const api = { scoreCard, scoreRow, has, isHero, isYoung, isDecoy, isCow, isScorch, scorchRow, weatherFor, scorchTargets, leaderEffect };
  root.GwentRules = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
