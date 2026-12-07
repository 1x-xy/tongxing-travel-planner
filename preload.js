'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('txDesktop', {
  desktop: true,
  getState: () => ipcRenderer.sendSync('db:getState'),
  setState: (value) => ipcRenderer.invoke('db:setState', value),
  getSettings: () => ipcRenderer.invoke('db:settings:get'),
  setSettings: (settings) => ipcRenderer.invoke('db:settings:set', settings),
  getStats: () => ipcRenderer.invoke('db:stats'),
  getDatabaseLocation: () => ipcRenderer.invoke('db:location'),
  aiGenerate: (payload) => ipcRenderer.invoke('ai:generate', payload),
  aiTest: () => ipcRenderer.invoke('ai:test'),
  appVersion: () => ipcRenderer.invoke('app:version'),
  newWindow: (query) => ipcRenderer.invoke('app:new-window', query),
  showDatabaseLocation: () => ipcRenderer.invoke('app:show-db-location')
});
