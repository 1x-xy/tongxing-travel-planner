'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('txDesktop', {
  desktop: true,
  getState: () => ipcRenderer.sendSync('db:getState'),
  setState: (value) => ipcRenderer.invoke('db:setState', value),
  getSettings: () => ipcRenderer.invoke('db:settings:get'),
  setSettings: (settings) => ipcRenderer.invoke('db:settings:set', settings),
  getAmapSettings: () => ipcRenderer.invoke('db:settings:amap:get'),
  setAmapSettings: (settings) => ipcRenderer.invoke('db:settings:amap:set', settings),
  amapStatus: () => ipcRenderer.invoke('amap:status'),
  amapTest: () => ipcRenderer.invoke('amap:test'),
  amapAround: (p) => ipcRenderer.invoke('amap:around', p),
  amapGeocode: (p) => ipcRenderer.invoke('amap:geocode', p),
  amapDirection: (p) => ipcRenderer.invoke('amap:direction', p),
  getStats: () => ipcRenderer.invoke('db:stats'),
  getDatabaseLocation: () => ipcRenderer.invoke('db:location'),
  aiGenerate: (payload) => ipcRenderer.invoke('ai:generate', payload),
  aiTest: () => ipcRenderer.invoke('ai:test'),
  appVersion: () => ipcRenderer.invoke('app:version'),
  newWindow: (query) => ipcRenderer.invoke('app:new-window', query),
  showDatabaseLocation: () => ipcRenderer.invoke('app:show-db-location')
});
