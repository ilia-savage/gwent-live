(function(root){
  'use strict';
  const t=root.GwentLocale.text;
  const maxBytes=96_000_000;

  function packError(result){
    const messages={
      archive:t('Не удалось прочитать ZIP-пакет.','Could not read the ZIP pack.'),
      manifest:t('Некорректный manifest.json в пакете.','Invalid manifest.json in the pack.'),
      size:t('Пакет превышает допустимый размер.','The pack exceeds the size limit.'),
      busy:t('Другой пакет уже импортируется. Повторите после завершения.','Another pack is importing. Try again when it finishes.'),
      image:t('Некорректный файл эталона.','Invalid reference image.'),
      card:t('В реестре нет карты из пакета.','A card in the pack is missing from the catalog.'),
      duplicate:t('Одно изображение назначено разным картам.','The same image is assigned to different cards.'),
      card_limit:t('Пакет превысит лимит в 32 эталона на карту.','The pack would exceed the limit of 32 references per card.'),
      audio:t('Некорректный файл реплики.','Invalid voice clip.'),
      voice_limit:t('Пакет превысит лимит в 30 реплик на карту для одного языка.','The pack would exceed 30 voices per card for one language.')
    };
    const message=Object.hasOwn(messages,result.errorCode)?messages[result.errorCode]:(globalThis.GwentLocale?.serverError?.(result.error) ?? result.error)||t('Импорт не удался.','Import failed.');
    return message+(result.detail?' '+result.detail:'');
  }

  async function upload(kind,file){
    if(file.size>(kind.startsWith('catalog-')?512_000_000:maxBytes))throw new Error(packError({errorCode:'size'}));
    let response;
    try{
      response=await fetch('/api/cards/'+kind,{method:'POST',headers:{'Content-Type':'application/zip'},body:file});
    }catch{
      throw new Error(t('Нет связи с сервером игры.','Could not connect to the game server.'));
    }
    const result=await response.json().catch(()=>null);
    if(!response.ok||!(result?.import||result?.preview))throw new Error(packError(result||{}));
    return result;
  }

  function referenceSummary({added,cards,disabled,backs}){
    const photos=added?t(`Добавлено изображений: ${added} · карт обновлено: ${cards}.`,`Images added: ${added} · cards updated: ${cards}.`):'';
    const backNotice=backs?t(`Добавлены рубашки для фракций: ${backs}.`,`Card backs added for ${backs} factions.`):'';
    const recognitionNotice=disabled?t(`Распознавание выключено у карт: ${disabled}.`,`Cards with recognition disabled: ${disabled}.`):'';
    return [photos||backNotice?'':t('Все эталоны из пакета уже добавлены.','All references from the pack are already attached.'),photos,backNotice,recognitionNotice].filter(Boolean).join(' ');
  }

  root.GwentPacks={upload,referenceSummary};
})(globalThis);
