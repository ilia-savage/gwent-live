(function(root){
  'use strict';
  const t=root.GwentLocale.text;
  const maxBytes=96_000_000;

  function packError(result){
    const messages={
      archive:t("Could not read the ZIP pack."),
      manifest:t("Invalid manifest.json in the pack."),
      size:t("The pack exceeds the size limit."),
      busy:t("Another pack is importing. Try again when it finishes."),
      image:t("Invalid reference image."),
      card:t("A card in the pack is missing from the catalog."),
      duplicate:t("The same image is assigned to different cards."),
      card_limit:t("The pack would exceed the limit of 32 references per card."),
      audio:t("Invalid voice clip."),
      voice_limit:t("The pack would exceed 30 voices per card for one language.")
    };
    const message=Object.hasOwn(messages,result.errorCode)?messages[result.errorCode]:(globalThis.GwentLocale?.serverError?.(result.error) ?? result.error)||t("Import failed.");
    return message+(result.detail?' '+result.detail:'');
  }

  async function upload(kind,file){
    if(file.size>(kind.startsWith('catalog-')?512_000_000:maxBytes))throw new Error(packError({errorCode:'size'}));
    let response;
    try{
      response=await fetch('/api/cards/'+kind,{method:'POST',headers:{'Content-Type':'application/zip'},body:file});
    }catch{
      throw new Error(t("Could not connect to the game server."));
    }
    const result=await response.json().catch(()=>null);
    if(!response.ok||!(result?.import||result?.preview))throw new Error(packError(result||{}));
    return result;
  }

  function referenceSummary({added,cards,disabled,backs}){
    const photos=added?t("Images added: {added} · cards updated: {cards}.", {added, cards}):'';
    const backNotice=backs?t("Card backs added for {backs} factions.", {backs}):'';
    const recognitionNotice=disabled?t("Cards with recognition disabled: {disabled}.", {disabled}):'';
    return [photos||backNotice?'':t("All references from the pack are already attached."),photos,backNotice,recognitionNotice].filter(Boolean).join(' ');
  }

  root.GwentPacks={upload,referenceSummary};
})(globalThis);
