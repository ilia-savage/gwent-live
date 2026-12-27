'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('GwentDesktop', {
  connectPhone: language => ipcRenderer.invoke('gwent:open-phone-settings', language)
});
