'use strict';
const {t, code} = globalThis.desktopLocale(new URLSearchParams(location.search).get('lang'));
document.documentElement.lang = code;
document.getElementById('subtitle').textContent = t("Preparing your table");
document.getElementById('note').textContent = t("The first launch takes longer while card packs are prepared.");
const stages = {
  launch: t("Starting the game…"),
  storage: t("Opening saved games and card catalog…"),
  media: t("Preparing card references, voices and sounds…"),
  references: t("Loading card recognition…"),
  server: t("Game server is ready…"),
  interface: t("Opening your table…"),
  ready: t("Ready")
};
let current = 0;
function render(status) {
  if (!stages[status?.stage] || !Number.isFinite(status.value) || status.value < current || status.value > 100) return;
  current = status.value;
  document.getElementById('stage').textContent = stages[status.stage];
  document.getElementById('progress').value = status.value;
}
render({stage:'launch',value:8});
if (window.GwentStartup) {
  const unsubscribe = window.GwentStartup.subscribe(render);
  window.addEventListener('pagehide', unsubscribe, {once:true});
  window.GwentStartup.status().then(render).catch(()=>{});
}
