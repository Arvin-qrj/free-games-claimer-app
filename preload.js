'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getStatus: () => ipcRenderer.invoke('get-status'),
  epicStartLogin: () => ipcRenderer.invoke('epic-start-login'),
  epicWaitLogin: () => ipcRenderer.invoke('epic-wait-login'),
  epicLogout: () => ipcRenderer.invoke('epic-logout'),
  setSteamCookie: (h) => ipcRenderer.invoke('steam-set-cookie', h),
  setSchedule: (s) => ipcRenderer.invoke('set-schedule', s),
  setAutoStart: (v) => ipcRenderer.invoke('set-autostart', v),
  claimNow: () => ipcRenderer.invoke('claim-now'),
  onLog: (cb) => ipcRenderer.on('log', (_e, line) => cb(line)),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
});
