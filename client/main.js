const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  desktopCapturer,
  session,
  safeStorage,
} = require('electron')
const crypto = require('crypto'),
  fs = require('fs'),
  path = require('path'),
  WS = require('ws')
let win, ws, key, pins, folder, source
function emit(...args) {
  if (!win.isDestroyed()) win.webContents.send('event', ...args)
}
function connect(_, opts) {
  ws?.terminate()
  let url
  try {
    url = new URL('wss://' + opts.address)
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw Error()
    if (!url.port && !opts.address.endsWith(':443')) url.port = 11000
  } catch {
    return emit('closed', 'Invalid address')
  }
  const s = (ws = new WS(url, {
    rejectUnauthorized: false,
    handshakeTimeout: 8000,
    maxPayload: 3000000,
    followRedirects: false,
  }))
  let reason = '',
    verified = false,
    challenge = false
  s.on('error', (e) => (reason = e.message))
  s.on('close', (_, message) => {
    if (ws === s) emit('closed', message.toString() || reason || 'Disconnected')
  })
  s.on('upgrade', (res) => {
    const fp = res.socket.getPeerCertificate().fingerprint256
    if (!fp || (pins[url.host] && pins[url.host] !== fp)) {
      reason = 'Server fingerprint changed'
      return
    }
    if (!pins[url.host]) {
      if (
        dialog.showMessageBoxSync(win, {
          type: 'question',
          title: 'Trust server?',
          message: url.host,
          detail: 'Compare SHA-256 with the server console before trusting.\n\n' + fp,
          buttons: ['Cancel', 'Trust server'],
          defaultId: 0,
          cancelId: 0,
        }) !== 1
      ) {
        reason = 'Connection cancelled'
        return
      }
      pins[url.host] = fp
      fs.writeFileSync(folder + '/pins.json', JSON.stringify(pins))
    }
    verified = true
  })
  s.on('open', () => {
    if (!verified) s.close()
  })
  s.on('message', (buf, binary) => {
    if (ws !== s || !verified) return
    if (binary) return emit('media', buf)
    let m
    try {
      m = JSON.parse(buf)
    } catch {
      return s.close()
    }
    if (!m) return
    if (!challenge) {
      if (m.t !== 'challenge' || !/^TSConnect\/v1\/[a-f0-9]{64}$/.test(m.nonce)) return s.close()
      challenge = true
      s.send(
        JSON.stringify({
          t: 'login',
          name: opts.name,
          password: opts.password,
          pub: crypto
            .createPublicKey(key)
            .export({ format: 'der', type: 'spki' })
            .toString('base64'),
          sig: crypto.sign(null, Buffer.from(m.nonce), key).toString('base64'),
        }),
      )
    } else emit('data', m)
  })
}
app.whenReady().then(() => {
  folder = app.getPath('userData')
  const identity = folder + '/identity.bin'
  if (!fs.existsSync(identity)) {
    const pem = crypto
      .generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'pem', type: 'pkcs8' })
    fs.writeFileSync(identity, safeStorage.encryptString(pem))
  }
  key = crypto.createPrivateKey(safeStorage.decryptString(fs.readFileSync(identity)))
  pins = fs.existsSync(folder + '/pins.json')
    ? JSON.parse(fs.readFileSync(folder + '/pins.json'))
    : {}
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 920,
    minHeight: 640,
    show: true,
    backgroundColor: '#202126',
    icon: __dirname + '/logo.png',
    webPreferences: { preload: __dirname + '/preload.js', backgroundThrottling: false },
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) =>
    cb(wc === win.webContents && ['media', 'display-capture'].includes(p)),
  )
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    const chosen = source
    source = null
    try {
      const video = (await desktopCapturer.getSources({ types: ['window', 'screen'] })).find(
        (v) => v.id === chosen?.id,
      )
      if (!video || req.frame !== win.webContents.mainFrame) return cb({})
      cb(chosen.audio ? { video, audio: 'loopback' } : { video })
    } catch {
      cb({})
    }
  })
  ipcMain.handle('list', async () =>
    (
      await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 160, height: 90 },
      })
    ).map((v) => ({ id: v.id, name: v.name, img: v.thumbnail.toDataURL() })),
  )
  ipcMain.handle('choose', (_, v) => {
    source = v
  })
  ipcMain.on('connect', connect)
  require('./hotkeys')(ipcMain, emit)
  ipcMain.on('attention', () => {
    if (!win.isFocused()) win.flashFrame(true)
  })
  win.on('focus', () => win.flashFrame(false))
  ipcMain.on('quit', () => ws?.close())
  ipcMain.on('send', (_, v) => {
    if (ws?.readyState === 1 && (!(v instanceof Uint8Array) || ws.bufferedAmount < 1500000))
      ws.send(v instanceof Uint8Array ? v : JSON.stringify(v))
  })
  win.loadFile(path.join(__dirname, 'index.html'))
})
app.on('window-all-closed', () => app.quit())
