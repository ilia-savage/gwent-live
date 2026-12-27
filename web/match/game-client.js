(function(root){
  function connect({onState,onConnection=()=>{},bootstrap=null,viewOnly=false}){
    let revision=-1,document=null,stopped=false,tail=Promise.resolve(),connected=false,poll=null;
    const id=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);
    function accept(value){if(stopped||value.revision<revision)return;const changed=value.revision!==revision;revision=value.revision;document=value;if(changed)onState(value);connected=true;onConnection(true);}
    async function request(path,options={},timeout=26000){
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
      if(!options.method)poll=controller;
      try{const response=await fetch(path,{...options,cache:'no-store',signal:controller.signal});const value=await response.json();if(!response.ok){const e=new Error((root.GwentLocale?.serverError?.(value.error) ?? value.error) || root.GwentLocale?.text('Ошибка сервера','Server error') || 'Server error');e.permanent=response.status<500;throw e;}return value;}
      finally{clearTimeout(timer);if(poll===controller)poll=null;}
    }
    function command(action){const commandId=id();const task=tail.then(async()=>{let last;for(let attempt=0;attempt<3;attempt++){try{const value=await request('/api/game/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:commandId,action,viewOnly})},10000);accept(value);return value;}catch(error){last=error;if(error.permanent)throw error;connected=false;onConnection(false,error.message);if(attempt<2)await new Promise(r=>setTimeout(r,800*(attempt+1)));}}throw last;});tail=task.catch(()=>{});return task;}
    const ready=(async()=>{while(!stopped){try{const value=await request('/api/game'+(viewOnly?'?view=1':''));if(stopped)return;accept(value);if(!value.state&&bootstrap)await command({type:'import',state:bootstrap()});return document;}catch(error){if(stopped)return;connected=false;onConnection(false,error.message);await new Promise(r=>setTimeout(r,1500));}}})();
    (async()=>{await ready;while(!stopped){try{accept(await request('/api/game?after='+revision+'&wait=20'+(viewOnly?'&view=1':'')));}catch(error){if(stopped)return;connected=false;onConnection(false,error.message);await new Promise(r=>setTimeout(r,1500));}}})();
    return {ready,command,get revision(){return revision;},get connected(){return connected;},get document(){return document;},stop(){stopped=true;poll?.abort();}};
  }
  root.GwentSession={connect};
})(globalThis);
