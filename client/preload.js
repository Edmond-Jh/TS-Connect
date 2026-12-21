const { contextBridge, ipcRenderer: i } = require('electron')
contextBridge.exposeInMainWorld('controls', {
  bindings: (v) => i.invoke('bindings', v),
  attention: () => i.send('attention'),
})
contextBridge.exposeInMainWorld('bridge', {
  on: (f) => i.on('event', (_, a, b) => f(a, b)),
  connect: (o) => i.send('connect', o),
  verifyChange: (fingerprint) => i.invoke('verify-change', fingerprint),
  cancelChange: () => i.send('cancel-change'),
  quit: () => i.send('quit'),
  send: (v) => i.send('send', v),
  list: () => i.invoke('list'),
  choose: (v) => i.invoke('choose', v),
})
