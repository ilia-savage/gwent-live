// Edition visibility is independent of the interface language.
((root)=>{
  'use strict';
  // Presentation only: never alias or remove edition-specific game records.
  const editionCounterparts = {
  "geralt-of-rivia-neutral": "retail-2025-geralt",
  "cirilla-fiona-elen-riannon-neutral": "retail-2025-ciri",
  "hjalmar-skellige": "retail-2025-hjalmar",
  "kambi-skellige": "retail-2025-kambi",
  "cow-neutral": "retail-2025-cow",
  "elven-skirmisher-skellige": "elven-skirmisher-scoiatael",
  "endrega-monsters": "retail-2025-endrega",
  "toad-monsters": "retail-2025-toad",
  "yaevinn-scoiatael": "retail-2025-yaevinn",
  "emhyr-var-emreis-invader-of-the-north-nilfgaard": "retail-2025-emhyr-invader",
  "emhyr-var-emreis-the-white-flame-nilfgaard": "retail-2025-emhyr-white-flame",
  "emhyr-var-emreis-the-relentless-nilfgaard": "retail-2025-emhyr-relentless",
  "francesca-findabair-daisy-of-the-valley-scoiatael": "retail-2025-francesca-daisy",
  "eredin-the-treacherous-monsters": "retail-2025-eredin-treacherous",
  "king-bran-skellige": "retail-2025-king-bran"
};
  function deck(profile,language='en'){return profile==='en'||profile==='ru'?profile:language==='ru'?'ru':'en';}
  function visible(card,profile,language='en'){
    return deck(profile,language)==='ru'?!card.id.startsWith('retail-2025-'):!Object.hasOwn(editionCounterparts,card.id);
  }
  // The artwork pack uses the original IDs. Only adapt the suggestion for review.
  function artworkCandidate(hit,cards,profile,language){
    const original=hit.card||cards.find(card=>card.id===hit.cardId);
    if(!original||deck(profile,language)!=='en'||!Object.hasOwn(editionCounterparts,original.id))return original;
    return cards.find(card=>card.id===editionCounterparts[original.id])||original;
  }
  root.GwentCatalogView={deck,visible,artworkCandidate,filter:(cards,profile,language)=>cards.filter(card=>visible(card,profile,language))};
})(globalThis);
