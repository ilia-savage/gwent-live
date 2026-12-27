(()=>{
  'use strict';
  // Phone sessions are scoped to a single screen by the Windows gateway.
  const phoneRole=/(?:^|;\s*)__Host-gwent_mode=(camera|players)(?:;|$)/.exec(document.cookie)?.[1];
  if(phoneRole){
    document.documentElement.classList.add('paired-phone');
    document.documentElement.dataset.phoneRole=phoneRole;
  }
  // Keep internal navigation in the installed app, including older saved links.
  const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
  if(standalone){
    document.documentElement.classList.add('standalone');
    for(const link of document.querySelectorAll('a[target="_blank"]')){
      if(new URL(link.href,location.href).origin===location.origin)link.removeAttribute('target');
    }
  }
  // Tapping the current tab must not reload a running camera or an editor draft.
  document.querySelector('.app-nav [aria-current="page"]')?.addEventListener('click',event=>event.preventDefault());
  // Safari's visual viewport shrinks over the keyboard. Leave the input and
  // editor actions accessible rather than floating navigation over the form.
  function keyboard(){
    const editing=document.activeElement?.matches('input:not([type=checkbox]):not([type=range]):not([type=file]),textarea');
    document.documentElement.classList.toggle('keyboard-open',!!editing&&!!window.visualViewport&&innerHeight-window.visualViewport.height>140);
  }
  if(window.visualViewport){visualViewport.addEventListener('resize',keyboard);visualViewport.addEventListener('scroll',keyboard);}
  document.addEventListener('focusin',keyboard);document.addEventListener('focusout',()=>setTimeout(keyboard,0));
  // Cache only the disconnected screen. Game state, recognition and live code
  // always use the server; an unavailable server must never look like a live game.
  if('serviceWorker' in navigator&&isSecureContext){
    window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(()=>{}));
  }
})();
