const {
  app,
  BrowserWindow,
  Notification,
  shell,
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
let win, ws, key, pins, folder, source, pendingChange

function savePin(host, fingerprint) {
  const file = path.join(folder, 'pins.json')
  const updated = { ...pins, [host]: fingerprint }
  const temporary = file + '.' + process.pid + '.tmp'
  fs.writeFileSync(temporary, JSON.stringify(updated), { mode: 0o600 })
  fs.renameSync(temporary, file)
  pins = updated
}
function emit(...args) {
  if (!win.isDestroyed()) win.webContents.send('event', ...args)
}
let retryTimer
function registerProfile() {
  const profile = path.join(folder, 'settings.json')
  const resume = path.join(folder, 'resume.bin')
  const token = process.argv.find((a) => /^--updated=[a-f0-9]{32}$/.test(a))?.slice(10)
  let pending
  if (fs.existsSync(resume)) {
    try {
      const data = JSON.parse(safeStorage.decryptString(fs.readFileSync(resume)))
      if (token && data.token === token && Date.now() - data.time < 300000) pending = data
    } catch {
      console.warn('Could not restore the previous session.')
    } finally {
      try {
        fs.unlinkSync(resume)
      } catch {}
    }
  }
  ipcMain.on('profile-read', (e) => {
    try {
      e.returnValue = JSON.parse(fs.readFileSync(profile, 'utf8'))
    } catch {
      e.returnValue = {}
    }
  })
  ipcMain.on('profile-save', (e, data) => {
    try {
      const raw = JSON.stringify(data)
      if (raw.length > 4000000) throw Error()
      const tmp = profile + '.' + process.pid + '.tmp'
      fs.writeFileSync(tmp, raw, { mode: 0o600 })
      fs.renameSync(tmp, profile)
      e.returnValue = true
    } catch {
      e.returnValue = false
    }
  })
  ipcMain.on('client-ready', (e, name) => {
    if (token) {
      win.show()
      win.focus()
      if (app.isPackaged) {
        try {
          fs.writeFileSync(path.join(path.dirname(process.execPath), '.ready-' + token), 'ready', {
            flag: 'wx',
          })
        } catch {}
      }
    }
    if (!pending || !name) return
    const { opts, session: previous, muted, deaf } = pending
    pending = null
    emit('resuming', { address: opts.address, room: previous.room, muted, deaf })
    connect({ ...opts, name }, undefined, previous)
  })
  return (token, flags) => {
    session.defaultSession.flushStorageData()
    if (!ws?.resume || ws.readyState !== WS.OPEN) return
    const record = {
      ...ws.resume,
      token,
      time: Date.now(),
      muted: !!flags?.muted || (!!ws.muted && !flags?.deaf && !flags?.ptt),
      deaf: !!flags?.deaf || !!ws.deaf,
    }
    fs.writeFileSync(resume, safeStorage.encryptString(JSON.stringify(record)), { mode: 0o600 })
  }
}

function cancelConnection() {
  clearTimeout(retryTimer)
  pendingChange = null
  const old = ws
  ws = null
  old?.terminate()
}
function connect(opts, expectedFingerprint, session = { token: crypto.randomUUID(), attempt: 0 }) {
  cancelConnection()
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
    handshakeTimeout: 18000,
    maxPayload: 3000000,
    followRedirects: false,
  }))
  let reason = '',
    verified = false,
    challenge = false,
    changed = null,
    newPin = null
  let lastResponse = Date.now(),
    authenticated = false,
    blocked = false
  const alive = () => {
    lastResponse = Date.now()
  }
  s.on('pong', alive)
  const watchdog = setInterval(() => {
    if (ws !== s || s.readyState !== WS.OPEN) return
    if (Date.now() - lastResponse > (authenticated ? 65000 : 30000)) s.terminate()
    else s.ping()
  }, 10000)
  s.on('error', (e) => (reason = e.message))
  s.on('close', (code, message) => {
    clearInterval(watchdog)
    if (ws !== s) return
    if (changed) {
      pendingChange = { opts, fingerprint: changed }
      emit('certificate-change', { host: url.host, previous: pins[url.host], current: changed })
    } else if (
      session.room &&
      !blocked &&
      [1001, 1005, 1006, 1011, 1012, 1013, 4001, 4002].includes(code)
    ) {
      const delay =
        Math.min(15000, 1000 * 2 ** Math.min(session.attempt++, 4)) +
        Math.floor(Math.random() * 400)
      emit('retry', { attempt: session.attempt, delay })
      retryTimer = setTimeout(() => connect(opts, undefined, session), delay)
    } else emit('closed', reason || message.toString() || 'Disconnected')
  })
  s.on('upgrade', (res) => {
    if (ws !== s) return
    const fp = res.socket.getPeerCertificate().fingerprint256
    if (!fp) {
      reason = 'Could not verify the server certificate'
      return
    }
    if (expectedFingerprint && expectedFingerprint !== fp) {
      reason = 'Server certificate changed again. Check the address and retry.'
      return
    }
    if (pins[url.host] && pins[url.host] !== fp && !expectedFingerprint) {
      changed = fp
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
    }
    if (pins[url.host] !== fp) newPin = fp
    verified = true
  })
  s.on('open', () => {
    if (!verified) {
      blocked = true
      s.terminate()
    } else alive()
  })
  s.on('message', (buf, binary) => {
    if (ws !== s || !verified) return
    alive()
    if (binary) {
      if (buf.length < 6) return
      if (buf[0] !== 1) {
        const id = buf.readUInt32BE(1)
        if (!s.watching?.has(id)) return
        if (buf[0] !== 4) {
          if ((s.inFlight || 0) >= 5) {
            s.skipped.add(id)
            return
          }
          if (buf[0] === 3) s.skipped.delete(id)
          if (s.skipped.has(id)) return
          s.inFlight = (s.inFlight || 0) + 1
        }
      }
      return emit('media', buf)
    }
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
          resumeRoom: session.room,
          session: session.token,
          subscriptions: true,
          password: opts.password,
          pub: crypto
            .createPublicKey(key)
            .export({ format: 'der', type: 'spki' })
            .toString('base64'),
          sig: crypto.sign(null, Buffer.from(m.nonce), key).toString('base64'),
        }),
      )
    } else {
      if (newPin && m.t === 'state') {
        try {
          savePin(url.host, newPin)
          newPin = null
        } catch {
          blocked = true
          reason = 'Could not save server certificate. Check local profile permissions.'
          s.terminate()
          return
        }
      }
      if (m.t === 'state') {
        const self = m.users?.find((u) => u.id === m.me)
        if (self) {
          for (const id of s.watching || []) {
            if (!m.users.some((u) => u.id === id && u.room === self.room && u.live)) {
              s.watching.delete(id)
              s.skipped.delete(id)
            }
          }
          if (
            !authenticated &&
            session.room &&
            self.room !== session.room &&
            m.rooms.some((r) => r.id === session.room)
          ) {
            // Older servers always place a reconnecting user in the lobby.
            s.send(JSON.stringify({ t: 'join', id: session.room }))
            authenticated = true
            return
          }
          authenticated = true
          s.resume = { opts, session }
          session.room = self.room
          session.attempt = 0
        }
      }
      emit('data', m)
    }
  })
}
app.whenReady().then(() => {
  const appId = 'EdmondJh.TSConnect'
  if (process.platform === 'win32') app.setAppUserModelId(appId)
  let shortcutReady = false
  function prepareNotifications() {
    if (shortcutReady || process.platform !== 'win32') return
    const link = path.join(
      app.getPath('appData'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'TS Connect.lnk',
    )
    if (fs.existsSync(link) && shell.readShortcutLink(link).appUserModelId !== appId) return
    shortcutReady = shell.writeShortcutLink(link, fs.existsSync(link) ? 'update' : 'create', {
      target: process.execPath,
      args: app.isPackaged ? '' : '"' + app.getAppPath() + '"',
      appUserModelId: appId,
      toastActivatorClsid: '{2001795C-3AC9-4FAF-83F1-813C1D349AFE}',
    })
  }
  require('./capture')(ipcMain, emit)
  ipcMain.on('private-notification', (_, msg) => {
    if (
      !Notification.isSupported() ||
      !msg ||
      typeof msg.name !== 'string' ||
      typeof msg.text !== 'string'
    )
      return
    try {
      prepareNotifications()
    } catch {
      win.flashFrame(true)
    }
    const connection = ws
    const n = new Notification({
      title: 'TS Connect · ' + msg.name.slice(0, 40),
      body: msg.text.slice(0, 180),
      silent: true,
      icon: path.join(__dirname, 'logo.png'),
    })
    n.on('click', () => {
      if (win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      if (ws === connection) emit('open-dm', msg.from)
    })
    n.on('failed', () => {
      if (!win.isDestroyed()) win.flashFrame(true)
    })
    n.show()
  })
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
  const beforeUpgrade = registerProfile()
  require('./updates').register(ipcMain, win, beforeUpgrade)
  ipcMain.handle('save-photo', async (_, data) => {
    if (
      typeof data !== 'string' ||
      data.length > 300000 ||
      !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(data)
    )
      return false
    const photo = Buffer.from(data.slice(23), 'base64')
    if (photo[0] !== 255 || photo[1] !== 216) return false
    try {
      const result = await dialog.showSaveDialog(win, {
        title: 'Save photo as',
        defaultPath: 'TS-Connect-' + Date.now() + '.jpg',
        filters: [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }],
      })
      if (result.canceled) return
      if (!/\.jpe?g$/i.test(result.filePath)) throw Error()
      await fs.promises.writeFile(result.filePath, photo)
    } catch {
      dialog.showErrorBox('Save photo', 'Choose a writable location and a .jpg file name.')
    }
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) =>
    cb(wc === win.webContents && ['media', 'display-capture', 'fullscreen'].includes(p)),
  )
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    const chosen = source
    source = null
    try {
      const video = (await desktopCapturer.getSources({ types: ['window', 'screen'] })).find(
        (v) => v.id === chosen?.id,
      )
      if (!video || req.frame !== win.webContents.mainFrame) return cb({})
      cb({ video })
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
  ipcMain.on('connect', (_, options) => connect(options))
  ipcMain.handle('verify-change', (_, input) => {
    if (!pendingChange || typeof input !== 'string') return false
    const value = input.replace(/[:\s-]/g, '').toUpperCase()
    if (value !== pendingChange.fingerprint.replaceAll(':', '')) return false
    connect(pendingChange.opts, pendingChange.fingerprint)
    return true
  })
  ipcMain.handle('replace-pin', () => {
    if (!pendingChange) return false
    const { opts, fingerprint } = pendingChange
    const result = dialog.showMessageBoxSync(win, {
      type: 'warning',
      title: 'Replace trusted certificate?',
      message: 'Trust this new certificate for ' + opts.address + '?',
      detail:
        'Compare this SHA-256 with the server owner before continuing. A different server could receive your password.\n\n' +
        fingerprint,
      buttons: ['Cancel', 'I verified it · Reconnect'],
      defaultId: 0,
      cancelId: 0,
    })
    if (result !== 1) return false
    // Keep the previous pin until login succeeds, and reject a second change.
    connect(opts, fingerprint)
    return true
  })
  ipcMain.on('cancel-change', () => {
    pendingChange = null
  })
  require('./hotkeys')(ipcMain, emit)
  ipcMain.on('attention', () => {
    if (!win.isFocused()) win.flashFrame(true)
  })
  win.on('focus', () => win.flashFrame(false))
  ipcMain.on('quit', () => {
    cancelConnection()
    emit('closed', 'Disconnected')
  })
  app.on('before-quit', cancelConnection)
  ipcMain.on('video-consumed', () => {
    if (ws?.inFlight) ws.inFlight--
  })
  ipcMain.on('send', (_, v) => {
    if (ws?.readyState !== 1) return
    if (!(v instanceof Uint8Array)) {
      if (v.t === 'mute') ws.muted = v.value
      if (v.t === 'deafen') ws.deaf = v.value
      if (v.t === 'watch') {
        ws.watching ??= new Set()
        ws.skipped ??= new Set()
        if (!v.multi) ws.watching.clear()
        if (v.leave) ws.watching.delete(v.id)
        else if (v.id != null) ws.watching.add(v.id)
        ws.skipped.delete(v.id)
      }
      return ws.send(JSON.stringify(v))
    }
    if (v[0] === 1) {
      if (ws.bufferedAmount < 512000) ws.send(v)
      return
    }
    if (ws.bufferedAmount > 180000) {
      if (!ws.waitForKey) emit('congested')
      ws.waitForKey = true
      return
    }
    if (v[0] === 3) ws.waitForKey = false
    if (!ws.waitForKey) ws.send(v)
  })
  win.loadFile(path.join(__dirname, 'index.html'))
})
app.on('window-all-closed', () => app.quit())
