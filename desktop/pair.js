'use strict';

const ru = navigator.language.startsWith('ru');
const t = (en, russian) => ru ? russian : en;
const title = document.getElementById('title');
const message = document.getElementById('message');
const button = document.getElementById('pair');
const code = location.hash.slice(1);
const valid = /^[A-Za-z0-9_-]{32}$/.test(code);
document.documentElement.lang = ru ? 'ru' : 'en';
document.title = title.textContent = t('Connect to Gwent Live', 'Подключение к Gwent Live');
message.textContent = valid
  ? t('Confirm that you want to connect this device.', 'Подтвердите подключение этого устройства.')
  : t('Scan a new QR code in the Windows app.', 'Отсканируйте новый QR-код из приложения Windows.');
button.hidden = !valid;
button.textContent = t('Connect', 'Подключить');

function hasSavedCalibration() {
  return new Promise(resolve => {
    const request = indexedDB.open('gwent-calibration');
    request.onupgradeneeded = () => {
      // Leave creation of a new calibration database to the camera page.
      request.transaction.abort();
      resolve(false);
    };
    request.onerror = request.onblocked = () => resolve(true);
    request.onsuccess = () => {
      const database = request.result;
      try {
        const count = database.transaction('profiles').objectStore('profiles').count();
        count.onsuccess = () => resolve(count.result > 0);
        count.onerror = () => resolve(true);
      } catch { resolve(true); }
      finally { database.close(); }
    };
  });
}

async function applyDefaults({ page, language, fieldLayout }) {
  try {
    if ((language === 'en' || language === 'ru') && localStorage.getItem('gwent-ui-language') === null)
      localStorage.setItem('gwent-ui-language', language);
    if (page === '/camera.html' && typeof fieldLayout === 'string' && /^(classic|retail-2025|manual|nlg-[a-z-]+)$/.test(fieldLayout) &&
        localStorage.getItem('gwent-field-layout') === null && !await hasSavedCalibration() &&
        localStorage.getItem('gwent-field-layout') === null)
      localStorage.setItem('gwent-field-layout', fieldLayout);
  } catch { /* Device storage is optional for pairing. */ }
}

button.onclick = async () => {
  button.disabled = true;
  try {
    const response = await fetch('/pair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code })
    });
    if (!response.ok) throw new Error();
    const invitation = await response.json();
    await applyDefaults(invitation);
    location.replace(invitation.page);
  } catch {
    message.textContent = t('Connection failed. Request a new QR code.', 'Подключиться не удалось. Создайте новый QR-код.');
    button.hidden = true;
  }
};
