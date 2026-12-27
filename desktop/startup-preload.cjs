'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('GwentStartup', {
  status: () => ipcRenderer.invoke('gwent:startup-status'),
  subscribe: listener => {
    const receive = (_event, status) => listener(status);
    ipcRenderer.on('gwent:startup-progress', receive);
    return () => ipcRenderer.removeListener('gwent:startup-progress', receive);
  }
});
