const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  request: (options) => ipcRenderer.invoke('http:request', options),
  notify: (payload) => ipcRenderer.invoke('notify:message', payload),
  listProfiles: () => ipcRenderer.invoke('profiles:list'),
  saveProfile: (profile) => ipcRenderer.invoke('profiles:save', profile),
  getProfile: (id) => ipcRenderer.invoke('profiles:get', id),
  deleteProfile: (id) => ipcRenderer.invoke('profiles:delete', id)
});
