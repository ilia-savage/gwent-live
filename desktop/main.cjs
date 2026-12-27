'use strict';

const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes, X509Certificate } = require('node:crypto');
const { createWriteStream, existsSync, mkdirSync } = require('node:fs');
const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const QRCode = require('qrcode');
const { interfaces, startLan } = require('./lan.cjs');
const { loadIdentity } = require('./lan-cert.cjs');
const { startupProgress } = require('./startup-progress.cjs');

app.setName('Gwent Live');
// Keep the existing profile when upgrading from Gwent Tabletop Companion.
app.setPath('userData', path.join(app.getPath('appData'), 'Gwent Tabletop Companion'));
const dataOverride = app.commandLine.getSwitchValue('user-data-dir');
if (dataOverride) app.setPath('userData', path.resolve(dataOverride));
const origin = 'http://127.0.0.1:4178';
let backend;
let window;
let closing = false;
let phoneWindow;
let lan;
let enablingLan = false;
let startupWindow;
let startupComplete = false;
let startupStatus = { stage: 'launch', value: 8 };

function updateStartup(stage) {
  const status = startupProgress(stage);
  if (!status || status.value < startupStatus.value) return;
  startupStatus = status;
  if (startupWindow && !startupWindow.isDestroyed()) {
    startupWindow.webContents.send('gwent:startup-progress', status);
    startupWindow.setProgressBar(status.value / 100);
  }
}

async function openStartup() {
  const ru = app.getLocale().startsWith('ru');
  startupWindow = new BrowserWindow({
    width: 460, height: 280, resizable: false, maximizable: false, minimizable: true,
    show: false, autoHideMenuBar: true, title: 'Gwent Live',
    backgroundColor: '#261710', icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      partition: 'gwent-startup', preload: path.join(__dirname, 'startup-preload.cjs'),
      nodeIntegration: false, contextIsolation: true, sandbox: true
    }
  });
  startupWindow.setMenu(null);
  startupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  startupWindow.webContents.on('will-navigate', event => event.preventDefault());
  startupWindow.on('close', () => { if (!startupComplete && !closing) app.quit(); });
  startupWindow.on('closed', () => { startupWindow = null; });
  ipcMain.handle('gwent:startup-status', event => {
    if (event.sender !== startupWindow?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Startup status is restricted to the loading window');
    return startupStatus;
  });
  await startupWindow.loadFile(path.join(__dirname, 'startup.html'), { query: { lang: ru ? 'ru' : 'en' } });
  if (!closing) { startupWindow.show(); updateStartup('launch'); }
}


function installPhoneMenu(desktopToken) {
  const label = app.getLocale().startsWith('ru') ? 'Подключить телефон' : 'Connect a phone';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Gwent Live', submenu: [
      { label, click: () => openPhoneSettings() },
      { label: app.getLocale().startsWith('ru') ? 'Открыть в браузере' : 'Open in browser', click: async () => {
        try {
          const response = await fetch(origin + '/api/desktop/browser', {method:'POST', headers:{Cookie:'gwent_desktop=' + desktopToken}, signal:AbortSignal.timeout(5000)});
          if (!response.ok) throw new Error('Could not open the local server in a browser');
          const {ticket} = await response.json();
          if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('Invalid browser handoff');
          await shell.openExternal(origin + '/desktop-browser?ticket=' + ticket);
        } catch (error) { dialog.showErrorBox('Gwent Live', error.message); }
      } },
      { type: 'separator' }, { role: 'quit' }
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }
  ]));

  function openPhoneSettings(language) {
    if (phoneWindow) { phoneWindow.focus(); return; }
    phoneWindow = new BrowserWindow({
      parent: window, width: 840, height: 850, minWidth: 420, minHeight: 540,
      title: language === 'ru' ? 'Подключить телефон' : language === 'en' ? 'Connect a phone' : label,
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'gwent-phone-settings', preload: path.join(__dirname, 'phone-preload.cjs'),
        nodeIntegration: false, contextIsolation: true, sandbox: true
      }
    });
    phoneWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    phoneWindow.webContents.on('will-navigate', event => event.preventDefault());
    phoneWindow.on('closed', () => { phoneWindow = null; });
    void phoneWindow.loadFile(path.join(__dirname, 'phone.html'), { query: language ? { lang: language } : {} });
  }

  ipcMain.handle('gwent:open-phone-settings', (event, language) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Phone setup is restricted to the local game window');
    const senderUrl = new URL(event.senderFrame.url);
    if (senderUrl.origin !== origin || !['/index.html', '/settings.html'].includes(senderUrl.pathname))
      throw new Error('Phone setup is restricted to the local game window');
    openPhoneSettings(language === 'en' ? 'en' : 'ru');
  });

  const status = () => ({ interfaces: interfaces(), origin: lan?.origin, devices: lan?.devices() ?? [] });
  ipcMain.handle('gwent:phone', async (event, action, value) => {
    if (event.sender !== phoneWindow?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Phone settings are restricted to the desktop app');
    if (action === 'status') return status();
    if (action === 'enable') {
      if (lan || enablingLan || !interfaces().some(item => item.address === value))
        throw new Error('Select an available local IPv4 address');
      enablingLan = true;
      try {
        const [identity, pairPage, pairScript] = await Promise.all([
          loadIdentity(path.join(app.getPath('userData'), 'lan-certificates'), value),
          readFile(path.join(__dirname, 'pair.html')), readFile(path.join(__dirname, 'pair.js'))
        ]);
        const certificate = new X509Certificate(identity.ca);
        if (closing) return status();
        const gateway = await startLan({ ip: value, identity, backend: origin, desktopToken, pairPage, pairScript });
        if (closing) gateway.close();
        else lan = Object.assign(gateway, { ip: value, certificate });
      } finally {
        enablingLan = false;
      }
      return status();
    }
    if (action === 'disable') {
      lan?.close();
      lan = undefined;
      return status();
    }
    if (!lan) throw new Error('Phone access is off');
    if (action === 'invite') {
      let preferences;
      const contents = window?.webContents;
      if (contents?.getURL().startsWith(origin + '/')) {
        try {
          preferences = await contents.executeJavaScript(`({
            language: localStorage.getItem('gwent-ui-language') || 'ru',
            fieldLayout: localStorage.getItem('gwent-field-layout')
          })`);
        } catch { /* The game window may be navigating. */ }
      }
      if (!lan || closing) throw new Error('Phone access is off');
      const invite = lan.invite(value, preferences);
      return { ...invite, qr: await QRCode.toDataURL(invite.url, { width: 240, margin: 3 }) };
    }
    if (action === 'revoke') {
      lan.revoke(value);
      return status();
    }
    if (action === 'certificate') {
      const { certificate, ip } = lan;
      const { canceled, filePath } = await dialog.showSaveDialog(phoneWindow, {
        defaultPath: `Gwent-Live-${ip}.cer`, filters: [{ name: 'X.509', extensions: ['cer'] }]
      });
      if (!canceled) await writeFile(filePath, certificate.raw);
      return !canceled;
    }
    throw new Error('Unknown phone setting');
  });
}

function startBackend() {
  const folder = app.isPackaged
    ? path.join(process.resourcesPath, 'backend')
    : path.join(__dirname, '../.tools/desktop-build/backend/gwent-server');
  const data = app.getPath('userData');
  const startupTimeout = existsSync(path.join(folder, '_internal', 'bundled-packs')) ? 600000 : 120000;
  const logFolder = app.getPath('logs');
  mkdirSync(logFolder, { recursive: true });
  const log = createWriteStream(path.join(logFolder, 'backend.log'));
  // Log writes are local and may fail independently of game storage.
  log.on('error', () => {});
  const token = randomBytes(32).toString('hex');
  backend = spawn(path.join(folder, 'gwent-server.exe'), [], {
    cwd: folder,
    env: {
      ...process.env,
      GWENT_HOST: '127.0.0.1',
      GWENT_PORT: '4178',
      GWENT_NODE: path.join(folder, 'node.exe'),
      GWENT_STATE_DB: path.join(data, 'state', 'game.sqlite3'),
      GWENT_MATCHER: 'cpu',
      GWENT_DESKTOP_SESSION: token,
      PYTHONIOENCODING: 'utf-8'
    },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });
  backend.stdin.on('error', () => {});
  backend.stdout.pipe(log, { end: false });
  backend.stderr.pipe(log, { end: false });
  backend.once('close', () => log.end());

  return new Promise((resolve, reject) => {
    let finished = false;
    const lines = readline.createInterface({ input: backend.stdout });
    const timer = setTimeout(() => finish(new Error('Backend startup timed out')), startupTimeout);
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      backend.removeListener('error', finish);
      backend.removeListener('exit', exited);
      if (error) reject(error);
      else resolve(token);
    }
    function exited(code) { finish(new Error(`Backend stopped (${code})`)); }
    backend.once('error', finish);
    backend.once('exit', exited);
    lines.on('line', line => {
      if (line.startsWith('GWENT_STARTUP ')) updateStartup(line.slice(14));
      if (line === 'GWENT_READY ' + origin) { updateStartup('server'); finish(); }
    });
  });
}

async function openGame() {
  await openStartup();
  if (closing) return;
  const token = await startBackend();
  if (closing) return;
  updateStartup('interface');
  backend.once('exit', () => {
    if (!closing) showError(new Error('Local game server stopped'));
  });
  await session.defaultSession.cookies.set({
    url: origin, name: 'gwent_desktop', value: token, httpOnly: true, sameSite: 'strict'
  });
  session.defaultSession.webRequest.onBeforeRequest(({ url }, reply) => {
    const target = new URL(url);
    reply({ cancel: target.origin !== origin && target.protocol !== 'data:' });
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    requestingOrigin === origin && permission === 'media');
  session.defaultSession.setPermissionRequestHandler((contents, permission, reply, details) => {
    const fromGame = new URL(contents.getURL()).origin === origin;
    const videoOnly = details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video';
    reply(fromGame && permission === 'media' && videoOnly);
  });
  window = new BrowserWindow({
    icon: path.join(__dirname, 'icon.ico'),
    width: 1240, height: 900, minWidth: 360, minHeight: 500, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'game-preload.cjs'),
      autoplayPolicy: 'no-user-gesture-required',
      nodeIntegration: false, contextIsolation: true, sandbox: true
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  window.once('ready-to-show', () => {
    if (closing) return;
    startupComplete = true;
    updateStartup('ready');
    window.show();
    startupWindow?.destroy();
  });
  window.on('closed', () => { window = null; });
  installPhoneMenu(token);
  await window.loadURL(origin + '/index.html');
}

function showError(error) {
  if (closing) return;
  startupWindow?.hide();
  const ru = app.getLocale().startsWith('ru');
  const title = ru ? 'Не удалось запустить Gwent Live' : 'Could not start Gwent Live';
  const details = ru ? 'Журнал сервера' : 'Server log';
  dialog.showErrorBox(title, `${error.message}\n\n${details}: ${path.join(app.getPath('logs'), 'backend.log')}`);
  app.quit();
}

app.on('before-quit', () => {
  closing = true;
  lan?.close();
  backend?.stdin.end();
  if (!startupComplete) backend?.kill();
});
app.on('window-all-closed', () => app.quit());

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const activeWindow = window || startupWindow;
    if (activeWindow?.isMinimized()) activeWindow.restore();
    activeWindow?.focus();
  });
  app.whenReady().then(openGame).catch(showError);
}
