(function(root){
  const t=root.GwentLocale?.text||((ru)=>ru);
  // One upload at a time: tracking and card scans share the same CPU service.
  let tail=Promise.resolve();
  function post(path,payload,timeout=20000){
    const task=tail.then(async()=>{
      const controller=typeof AbortController!=='undefined'?new AbortController():null;
      const timer=controller?setTimeout(()=>controller.abort(),timeout):null;
      try{
        const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),cache:'no-store',...(controller?{signal:controller.signal}:{})});
        let data;
        try{data=typeof response.text==='function'?JSON.parse(await response.text()):await response.json();}
        catch{const error=new Error(t('Сервер вернул неполный ответ. Повторю поиск со свежим кадром.','The server returned an incomplete response. Retrying with a fresh frame.'));error.retryable=true;throw error;}
        if(!response.ok){const error=new Error(response.status===429?t('Сервер занят обработкой кадра.','The server is processing another frame.'):(globalThis.GwentLocale?.serverError?.(data?.error) ?? data?.error)||t(`Ошибка сервера (${response.status}).`,`Server error (${response.status}).`));error.retryable=[429,502,503,504].includes(response.status);throw error;}
        return data;
      }catch(error){
        if(error.retryable===undefined)error.retryable=true;
        throw error;
      }finally{if(timer!==null)clearTimeout(timer);}
    });
    tail=task.catch(()=>{});
    return task;
  }
  root.GwentVision={post};if(typeof module!=='undefined')module.exports=root.GwentVision;
})(globalThis);
