'use strict';

const language = new URLSearchParams(location.search).get('lang');
const ru = language ? language === 'ru' : navigator.language.startsWith('ru');
const t = (en, russian) => ru ? russian : en;
const $ = id => document.getElementById(id);
const run = window.gwentPhone.run;
let working = false;
let invitation;
let activeOrigin;
let interfaceList;
let deviceList;
if (ru) {
  document.documentElement.lang = 'ru';
  document.title = 'Подключить телефон';
  $('url').setAttribute('aria-label', 'Ссылка для подключения');
  for (const el of document.querySelectorAll('[data-ru]')) el.textContent = el.dataset.ru;
}

function render(state) {
  $('on').hidden = !state.origin;
  $('off').hidden = !!state.origin;
  if (state.origin !== activeOrigin) {
    invitation = undefined;
    activeOrigin = state.origin;
  }
  $('origin').textContent = state.origin || '';
  $('connection-state').textContent = state.origin ? t('Phone access is on', 'Доступ для телефонов включён') : t('Access is off', 'Доступ выключен');
  $('connection-state').dataset.active = String(!!state.origin);
  $('devices-empty').hidden = state.devices.length > 0;
  const select = $('ip');
  const network = JSON.stringify(state.interfaces);
  if (interfaceList !== network) {
    interfaceList = network;
    const previous = select.value;
    select.replaceChildren(...state.interfaces.map(({ name, address }) => new Option(name + ' · ' + address, address)));
    if (state.interfaces.some(item => item.address === previous)) select.value = previous;
  }
  $('enable').disabled = !select.options.length;
  if (!state.origin && !select.options.length)
    $('status').textContent = t('No private IPv4 address found.', 'Адрес в домашней сети пока не найден.');
  const devices = JSON.stringify(state.devices);
  if (deviceList !== devices) {
    deviceList = devices;
    $('devices').replaceChildren(...state.devices.map(device => {
      const item = document.createElement('li');
      const role = device.role === 'camera' ? t('Camera', 'Камера') : t('Players', 'Игроки');
      item.textContent = role + ' · ' + new Date(device.joined).toLocaleTimeString();
      const button = document.createElement('button');
      button.textContent = t('Disconnect', 'Отключить');
      button.onclick = () => action('revoke', device.id);
      item.append(button);
      return item;
    }));
  }
  if (invitation && (invitation.expires <= Date.now() || state.devices.some(device =>
    device.role === invitation.role && device.joined >= invitation.created))) invitation = undefined;
  $('invite').hidden = !invitation;
  for (const button of document.querySelectorAll('[data-role]')) button.setAttribute('aria-pressed', String(button.dataset.role === invitation?.role));
}

async function action(name, value) {
  if (working) return;
  working = true;
  $('status').textContent = '';
  try {
    const created = Date.now();
    const result = await run(name, value);
    if (name === 'invite') {
      invitation = { ...result, role: value, created };
      $('qr').src = result.qr;
      $('url').value = result.url;
      $('invite').hidden = false;
      for (const button of document.querySelectorAll('[data-role]')) button.setAttribute('aria-pressed', String(button.dataset.role === value));
    } else if (name === 'certificate') {
      if (result) $('status').textContent = t('Certificate saved.', 'Сертификат сохранён.');
    } else render(result);
  } catch (error) {
    $('status').textContent = t('Phone access error. ', 'Ошибка подключения. ') + error.message;
  } finally { working = false; }
}

$('enable').onclick = () => action('enable', $('ip').value);
$('disable').onclick = () => action('disable');
$('certificate').onclick = () => action('certificate');
for (const button of document.querySelectorAll('[data-role]')) button.onclick = () => action('invite', button.dataset.role);
async function refresh() {
  if (working) return;
  try {
    const state = await run('status');
    if (!working) render(state);
  } catch { /* The window may be closing. */ }
}
void refresh();
setInterval(refresh, 1500);
