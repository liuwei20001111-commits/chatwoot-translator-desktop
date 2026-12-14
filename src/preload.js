const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  request: (options) => ipcRenderer.invoke('http:request', options),
  notify: (payload) => ipcRenderer.invoke('notify:message', payload)
});
