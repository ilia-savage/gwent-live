'use strict';
const ru = new URLSearchParams(location.search).get('lang') === 'ru';
document.documentElement.lang = ru ? 'ru' : 'en';
document.getElementById('subtitle').textContent = ru ? 'Готовим игровой стол' : 'Preparing your table';
document.getElementById('note').textContent = ru ? 'Первый запуск дольше: подготавливаются пакеты карт.' : 'The first launch takes longer while card packs are prepared.';
const stages = {
  launch: ['Запускаем игру…', 'Starting the game…'],
  storage: ['Открываем сохранения и реестр…', 'Opening saved games and card catalog…'],
  media: ['Подготавливаем эталоны, реплики и звуки…', 'Preparing card references, voices and sounds…'],
  references: ['Загружаем распознавание карт…', 'Loading card recognition…'],
  server: ['Сервер игры готов…', 'Game server is ready…'],
  interface: ['Открываем игровой стол…', 'Opening your table…'],
  ready: ['Готово', 'Ready']
};
let current = 0;
function render(status) {
  if (!stages[status?.stage] || !Number.isFinite(status.value) || status.value < current || status.value > 100) return;
  current = status.value;
  document.getElementById('stage').textContent = stages[status.stage][ru ? 0 : 1];
  document.getElementById('progress').value = status.value;
}
render({stage:'launch',value:8});
if (window.GwentStartup) {
  const unsubscribe = window.GwentStartup.subscribe(render);
  window.addEventListener('pagehide', unsubscribe, {once:true});
  window.GwentStartup.status().then(render).catch(()=>{});
}
