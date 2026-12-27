'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gwentPhone', {
  run: (action, value) => ipcRenderer.invoke('gwent:phone', action, value)
});
