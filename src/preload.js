const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lex', {
  onOpen: (cb) => ipcRenderer.on('open', (_e, payload) => cb(payload)),
  onHidden: (cb) => ipcRenderer.on('hidden', () => cb()),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  quick: (word, context) => ipcRenderer.invoke('lookup:quick', { word, context }),
  translate: (text) => ipcRenderer.invoke('lookup:translate', { text }),
  family: (lemma) => ipcRenderer.invoke('lookup:family', { lemma }),
  full: (word, quick, context) => ipcRenderer.invoke('lookup:full', { word, quick, context }),
  notebook: () => ipcRenderer.invoke('notebook:get'),
  save: (item) => ipcRenderer.invoke('notebook:add', item),
  unsave: (lemma) => ipcRenderer.invoke('notebook:remove', lemma),
  exportNotebook: () => ipcRenderer.invoke('notebook:export'),
  hide: () => ipcRenderer.send('popup:hide'),
  setView: (view) => ipcRenderer.send('popup:view', view),
  tts: (text, language, voice) => ipcRenderer.invoke('tts:speak', { text, language, voice }),
  fit: (size) => ipcRenderer.invoke('popup:fit', size),
  pin: (pinned) => ipcRenderer.send('popup:pin', pinned),
  openExternal: (url) => ipcRenderer.send('open:external', url),
});
