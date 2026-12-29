const { contextBridge, ipcRenderer: i } = require('electron')
contextBridge.exposeInMainWorld('controls', {
  bindings: (v) => i.invoke('bindings', v),
  notify: (m) => i.send('private-notification', m),
  attention: () => i.send('attention'),
})
contextBridge.exposeInMainWorld('bridge', {
  on: (f) =>
    i.on('event', (_, a, b) => {
      try {
        f(a, b)
      } finally {
        if (a === 'media' && (b[0] === 2 || b[0] === 3)) i.send('video-consumed')
      }
    }),
  connect: (o) => i.send('connect', o),
  verifyChange: (fingerprint) => i.invoke('verify-change', fingerprint),
  replacePin: () => i.invoke('replace-pin'),
  updates: () => i.invoke('updates'),
  install: (version, flags) => i.invoke('install', version, flags),
  ready: (name) => i.send('client-ready', name),
  savePhoto: (data) => i.invoke('save-photo', data),
  readProfile: () => i.sendSync('profile-read'),
  backup: (data) => i.sendSync('profile-save', data),
  cancelChange: () => i.send('cancel-change'),
  quit: () => i.send('quit'),
  send: (v) => i.send('send', v),
  list: () => i.invoke('list'),
  capture: (id) => i.invoke('start-audio', id),
  stopCapture: () => i.send('stop-audio'),
  choose: (v) => i.invoke('choose', v),
})
