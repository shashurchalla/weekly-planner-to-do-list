'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['state', 'win:focus', 'win:summoned', 'open', 'context', 'context:navigate', 'plugins:changed', 'bridge:request', 'settings:changed', 'ai:changed', 'settings:popout', 'settings:tab', 'do', 'memory:changed', 'win:anim', 'reminder'];

contextBridge.exposeInMainWorld('native', {
  // data
  load: () => ipcRenderer.invoke('data:load'),
  save: (data) => ipcRenderer.invoke('data:save', data),
  saveSync: (data) => ipcRenderer.sendSync('data:save-sync', data),
  exportData: (data) => ipcRenderer.invoke('data:export', data),
  importData: () => ipcRenderer.invoke('data:import'),
  plannerChanged: (payload) => ipcRenderer.send('planner:changed', payload),

  // settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  setHotkey: (which, accel) => ipcRenderer.invoke('settings:hotkey', { which, accel }),
  pauseHotkey: (pause) => ipcRenderer.invoke('settings:hotkey-pause', pause),
  liveContext: (on) => ipcRenderer.invoke('context:live', on),

  // window
  cmd: (name, arg) => ipcRenderer.invoke('win:cmd', name, arg),
  setBounds: (b) => ipcRenderer.send('win:setBounds', b),
  editCmd: (cmd) => ipcRenderer.invoke('edit:cmd', cmd),
  nextReminder: () => ipcRenderer.invoke('reminders:next'),
  testNotification: () => ipcRenderer.invoke('reminders:test'),
  openDataFolder: () => ipcRenderer.invoke('data:openFolder'),
  settingsWin: {
    open: (opts) => ipcRenderer.invoke('settingsWin:open', opts),
    isOpen: () => ipcRenderer.invoke('settingsWin:isOpen'),
    move: (p) => ipcRenderer.send('settingsWin:move', p),
    focus: (drop) => ipcRenderer.invoke('settingsWin:focus', !!drop),
    dock: (tab) => ipcRenderer.invoke('settingsWin:dock', tab),
  },

  // plugins & AI
  plugins: () => ipcRenderer.invoke('plugins:summary'),
  reloadPlugins: () => ipcRenderer.invoke('plugins:reload'),
  openPluginsFolder: () => ipcRenderer.invoke('plugins:openFolder'),
  runPluginCommand: (id) => ipcRenderer.invoke('plugins:run', id),
  askAI: (req) => ipcRenderer.invoke('ai:ask', req),
  ai: {
    get: () => ipcRenderer.invoke('ai:get'),
    save: (draft) => ipcRenderer.invoke('ai:save', draft),
    remove: (id) => ipcRenderer.invoke('ai:remove', id),
    move: (id, dir) => ipcRenderer.invoke('ai:move', id, dir),
    reveal: (id) => ipcRenderer.invoke('ai:reveal', id),
    models: (id) => ipcRenderer.invoke('ai:models', id),
    test: (id) => ipcRenderer.invoke('ai:test', id),
    openUrl: (url) => ipcRenderer.invoke('ai:openUrl', url),
    cancel: (reqId) => ipcRenderer.invoke('ai:cancel', reqId),
    history: (action, arg) => ipcRenderer.invoke('ai:history', action, arg),
    memory: (action, text, base) => ipcRenderer.invoke('ai:memory', action, text, base),
  },
  bridgeRespond: (msg) => ipcRenderer.send('bridge:response', msg),

  on: (channel, fn) => {
    if (EVENTS.includes(channel)) ipcRenderer.on(channel, (_e, v) => fn(v));
  },
});
