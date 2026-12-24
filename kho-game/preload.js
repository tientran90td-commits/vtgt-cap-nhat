'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (name) => (...a) => ipcRenderer.invoke(name, ...a);
contextBridge.exposeInMainWorld('kho', {
  state: call('state'),
  refresh: call('refresh'),
  install: call('install'),
  start: call('start'),
  stop: call('stop'),
  openView: call('openView'),
  copyViewLink: call('copyViewLink'),
  openPanel: call('openPanel'),
  openFolder: call('openFolder'),
  importOld: call('importOld'),
  remoteConfig: call('remoteConfig'),
  updateApp: call('updateApp'),
  on: (ch, fn) => ipcRenderer.on(ch, (_e, d) => fn(d)),
});
