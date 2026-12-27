(function(root){'use strict';
let revision=root.GwentRegistryRevision??-1,busy=false;
async function refresh(){if(busy||document.hidden)return;busy=true;try{const check=await fetch('/api/cards?summary=1',{cache:'no-store'});if(!check.ok)return;const summary=await check.json();if(summary.revision===revision&&summary.referenceProfile===root.GwentReferenceProfile)return;const response=await fetch('/api/cards',{cache:'no-store'});if(!response.ok)return;const doc=await response.json();root.GwentReferenceProfile=doc.referenceProfile;root.GwentFullCatalog=doc.cards;root.GwentModel?.setCatalog(doc.cards);revision=doc.revision;root.dispatchEvent(new CustomEvent('gwent-registry-updated',{detail:{revision,cards:doc.cards}}));}catch{}finally{busy=false;}}
root.GwentRegistry={refresh};setInterval(refresh,5000);root.addEventListener('focus',refresh);void refresh();
})(globalThis);
