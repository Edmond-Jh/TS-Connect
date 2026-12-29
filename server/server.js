const fs = require('node:fs'),
  crypto = require('node:crypto'),
  https = require('node:https')
const { WebSocketServer } = require('ws')
let dir = process.env.DATA_DIR || './data'
fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
let file = dir + '/state.json'
const id = () => crypto.randomUUID()
const db = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file))
  : {
      key: crypto.randomBytes(20).toString('hex'),
      grants: {},
      roles: [
        { id: 'owner', name: 'Owner', manage: true, share: true },
        { id: 'member', name: 'Member', share: true },
      ],
      rooms: [
        { id: 'lobby', name: 'Lobby' },
        { id: 'gaming', name: 'Gaming' },
        { id: 'one', name: 'Room 1', parent: 'gaming' },
        { id: 'two', name: 'Room 2', parent: 'gaming' },
        { id: 'stream', name: 'Screening Room' },
        { id: 'afk', name: 'AFK' },
      ],
    }
function save() {
  fs.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 })
  fs.renameSync(file + '.tmp', file)
}
const clients = new Map(),
  name = process.env.SERVER_NAME || 'TS Connect',
  port = Number(process.env.PORT || 11000)
const room = (k) => db.rooms.find((x) => x.id === k)
const role = (u) => db.roles.find((r) => r.id === db.grants[u.uid]) || db.roles[1]
const send = (s, m) => {
  if (s.readyState === 1) s.send(JSON.stringify(m))
}
// Accept bounded baseline JPEGs produced by the client's canvas encoder.
function validPhoto(data) {
  if (
    typeof data !== 'string' ||
    data.length > 300000 ||
    !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return false
  const b = Buffer.from(data.slice(23), 'base64')
  if (b.length < 32 || b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9)
    return false
  let frame = false
  for (let i = 2; i + 4 < b.length;) {
    if (b[i] !== 255) return false
    const type = b[i + 1],
      length = b.readUInt16BE(i + 2)
    if (length < 2 || i + 2 + length > b.length) return false
    if (type === 0xda) return frame && length >= 8
    if (type === 0xc0) {
      if (frame || length !== 17) return false
      const w = b.readUInt16BE(i + 7),
        h = b.readUInt16BE(i + 5)
      if (!w || !h || Math.max(w, h) > 1600) return false
      frame = true
    } else if (![0xe0, 0xe2, 0xdb, 0xc4, 0xdd].includes(type)) return false
    i += length + 2
  }
  return false
}
function clearViewers(id) {
  for (const p of clients.values()) if (p.watching.delete(id)) p.waitForKey.delete(id)
}
function audience() {
  const audiences = new Map()
  for (const s of clients.values())
    for (const id of s.watching) audiences.set(id, (audiences.get(id) || 0) + 1)
  for (const s of clients.values()) {
    if (s.user.live && s.viewers !== (audiences.get(s.user.id) || 0)) {
      s.viewers = audiences.get(s.user.id) || 0
      if (s.optIn) send(s, { t: 'viewers', count: s.viewers })
    }
  }
}
function state() {
  audience()
  const users = Array.from(clients.values(), (s) => ({
    ...s.user,
    viewers: s.viewers || 0,
    role: role(s.user).id,
  }))
  for (const s of clients.values()) {
    send(s, {
      t: 'state',
      protocol: 2,
      history: true,
      multi: true,
      photos: true,
      subscriptions: true,
      name,
      rooms: db.rooms,
      roles: db.roles,
      users,
      me: s.user.id,
    })
  }
}
let serial = 0,
  history
function connect(s) {
  const alive = () => {
    s.lastSeen = Date.now()
  }
  s.watching = new Set()
  alive()
  s.on('pong', alive)
  const nonce = 'TSConnect/v1/' + crypto.randomBytes(32).toString('hex')
  const timer = setTimeout(() => s.terminate(), 30000)
  send(s, { t: 'challenge', nonce })
  s.on('error', () => s.terminate())
  s.on('close', () => {
    clearTimeout(timer)
    if (s.user && clients.delete(s.user.id)) {
      clearViewers(s.user.id)
      state()
    }
  })
  let epoch = 0,
    bytes = 0,
    count = 0
  s.on('message', (buf, binary) => {
    alive()
    const now = Math.floor(Date.now() / 1000)
    if (now !== epoch) {
      epoch = now
      bytes = count = 0
    }
    if (
      (bytes += buf.length) > 8000000 ||
      (!binary && ++count > 40) ||
      (!binary && buf.length > 305000)
    )
      return s.terminate()
    const u = s.user
    if (binary) {
      if (bytes > 4000000) return
      if (!u || buf.length < 6 || ![1, 2, 3, 4].includes(buf[0])) return
      if (buf[0] === 1 ? u.muted || u.deafened : !u.live || !role(u).share) return
      buf.writeUInt32BE(u.id, 1)
      for (const p of clients.values()) {
        if (p === s || p.user.room !== u.room || p.readyState !== 1) continue
        if (buf[0] === 1) {
          if (!p.user.deafened && p.bufferedAmount < 512000) p.send(buf)
          continue
        }
        // Never queue an entire stream behind a slow listener's voice traffic.
        if (!p.watching.has(u.id) || (p.user.deafened && buf[0] === 4)) continue
        if (p.bufferedAmount > 128000) {
          p.waitForKey.add(u.id)
          continue
        }
        if (buf[0] === 3) p.waitForKey.delete(u.id)
        if (!p.waitForKey.has(u.id)) p.send(buf)
      }
      return
    }
    let m
    try {
      m = JSON.parse(buf)
    } catch {
      return s.terminate()
    }
    if (!m || typeof m.t !== 'string') return
    if (buf.length > 24576 && !(u && m.t === 'dm' && m.photo)) return
    const label = typeof m.name === 'string' ? m.name.trim().slice(0, 40) : ''
    if (!u) {
      try {
        if (m.t !== 'login' || !label || m.password !== (process.env.SERVER_PASSWORD || ''))
          throw Error()
        const pub = crypto.createPublicKey({
          key: Buffer.from(m.pub, 'base64'),
          type: 'spki',
          format: 'der',
        })
        if (
          pub.asymmetricKeyType !== 'ed25519' ||
          !crypto.verify(null, Buffer.from(nonce), pub, Buffer.from(m.sig, 'base64'))
        )
          throw Error()
        const uid = crypto
          .createHash('sha256')
          .update(pub.export({ type: 'spki', format: 'der' }))
          .digest('hex')
        const previous = [...clients.values()].find((p) => p.user.uid === uid)
        const token =
          typeof m.session === 'string' && /^[a-f0-9-]{36}$/.test(m.session) ? m.session : null
        if (previous) {
          if (!token || previous.token !== token) return s.close(4001, 'Identity already connected')
          clearViewers(previous.user.id)
          clients.delete(previous.user.id)
          previous.close(4004, 'Session resumed')
        }
        s.token = token
        s.optIn = m.subscriptions === true
        s.waitForKey = new Set()
        if (clients.size >= Number(process.env.MAX_USERS || 50)) return s.close(4002, 'Server full')
        clearTimeout(timer)
        s.user = {
          id: ++serial,
          uid,
          name: label,
          room: room(m.resumeRoom)?.id || 'lobby',
          muted: true,
          deafened: false,
          live: false,
        }
        clients.set(serial, s)
        state()
        for (const p of clients.values())
          if (p.avatar) send(s, { t: 'avatar', id: p.user.id, image: p.avatar })
        return
      } catch {
        return s.close(4003, 'Login failed. Check password.')
      }
    }
    const fail = (msg) => send(s, { t: 'error', msg })
    switch (m.t) {
      case 'history': {
        if (typeof m.key !== 'string' || (m.key !== u.room && !/^dm:[a-f0-9]{64}$/.test(m.key)))
          return
        if (m.before !== undefined && (!Number.isSafeInteger(m.before) || m.before < 1)) return
        if (s.bufferedAmount < 1000000) send(s, history.page(u, m.key, m.before))
        return
      }
      case 'threads':
        send(s, { t: 'threads', peers: history.threads(u.uid) })
        return
      case 'profile': {
        if (
          !label ||
          typeof m.image !== 'string' ||
          m.image.length > 16000 ||
          (m.image && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(m.image))
        )
          return fail('Invalid profile')
        if (Date.now() < (s.nextProfile || 0))
          return fail('Please wait a moment before updating your profile')
        s.nextProfile = Date.now() + 500
        const changed = u.name !== label
        u.name = label
        if (changed) state()
        if (s.avatar !== m.image) {
          s.avatar = m.image
          for (const p of clients.values()) send(p, { t: 'avatar', id: u.id, image: s.avatar })
        }
        return
      }
      case 'dm':
      case 'poke': {
        const peer = clients.get(m.id)
        if (!peer || peer === s || peer.user.uid !== m.uid || peer.readyState !== 1)
          return fail('User is no longer online')
        if (m.t === 'poke') {
          if (Date.now() < (s.nextPoke || 0)) return fail('Please wait 5 seconds between pokes')
          s.nextPoke = Date.now() + 5000
        }
        const text =
          typeof m.text === 'string' ? m.text.trim().slice(0, m.t === 'poke' ? 180 : 1500) : ''
        const photo = m.t === 'dm' && m.photo
        if (photo) {
          if (Date.now() < (s.nextPhoto || 0))
            return fail('Wait a second before sending another photo.')
          if (!validPhoto(photo)) return fail('Invalid photo')
          s.nextPhoto = Date.now() + 1000
        }
        if (!photo && !text && m.t === 'dm') return
        const event = {
          t: m.t,
          from: u.uid,
          to: peer.user.uid,
          name: u.name,
          recipient: peer.user.name,
          text: text || 'Photo',
          ...(photo ? { photo } : {}),
        }
        if (m.t === 'dm' && !history.store(event))
          return fail('Could not save your message. Check server storage.')
        send(peer, event)
        send(s, event)
        return
      }
      case 'ping':
        return send(s, { t: 'pong', at: m.at })
      case 'chat': {
        if (typeof m.text !== 'string' || !m.text.trim()) return
        const event = {
          t: 'chat',
          room: u.room,
          from: u.id,
          uid: u.uid,
          name: u.name,
          text: m.text.trim().slice(0, 1500),
        }
        if (!history.store(event)) return fail('Could not save your message. Check server storage.')
        for (const p of clients.values()) if (p.user.room === u.room) send(p, event)
        return
      }
      case 'deafen':
        if (typeof m.value !== 'boolean' || u.deafened === m.value) return
        u.deafened = m.value
        if (m.value) {
          s.wasMuted = u.muted
          u.muted = true
        } else u.muted = s.wasMuted
        break
      case 'mute':
        if (u.deafened) s.wasMuted = !!m.value
        else u.muted = !!m.value
        break
      case 'watch': {
        if (!s.optIn) return
        if (!m.multi || m.id === null) {
          s.watching.clear()
          s.waitForKey.clear()
          if (m.id === null) return state()
        }
        if (m.leave) {
          s.waitForKey.delete(m.id)
          if (s.watching.delete(m.id)) state()
          return
        }
        const remote = clients.get(m.id)
        if (!remote || remote === s || !remote.user.live || remote.user.room !== u.room) {
          audience()
          return fail('Stream ended')
        }
        s.watching.add(m.id)
        state()
        s.waitForKey.add(m.id)
        if ((remote.nextKey || 0) < Date.now()) {
          remote.nextKey = Date.now() + 700
          send(remote, { t: 'keyframe' })
        }
        return
      }
      case 'live':
        if (m.value && !role(u).share) return fail('Screen sharing is disabled for this role')
        s.viewers = undefined
        u.live = !!m.value
        if (!u.live) clearViewers(u.id)
        break
      case 'join':
        if (!room(m.id)) return fail('Unknown channel')
        clearViewers(u.id)
        s.watching.clear()
        s.waitForKey.clear()
        if (u.deafened) s.wasMuted = true
        u.room = m.id
        u.live = false
        u.muted = true
        break
      case 'claim':
        if (!db.key || m.key !== db.key) return fail('Invalid or already used privilege key')
        db.grants[u.uid] = 'owner'
        db.key = null
        save()
        break
      case 'create':
      case 'rename':
      case 'delete':
        if (!role(u).manage) return fail('Channel permission required')
        if (m.t === 'create') {
          if (!label || db.rooms.length >= 100 || (m.parent && !room(m.parent)))
            return fail('Invalid channel')
          db.rooms.push({ id: id(), name: label, parent: m.parent || null })
        } else {
          if (!room(m.id)) return fail('Unknown channel')
          if (m.t === 'rename' && label) room(m.id).name = label
          if (m.t === 'delete') {
            if (
              m.id === 'lobby' ||
              db.rooms.some((r) => r.parent === m.id) ||
              [...clients.values()].some((p) => p.user.room === m.id)
            )
              return fail('Only empty leaf channels outside the lobby can be deleted')
            db.rooms = db.rooms.filter((r) => r.id !== m.id)
          }
        }
        save()
        break
      case 'role':
      case 'assign':
        if (role(u).id !== 'owner') return fail('Owner permission required')
        if (m.t === 'role') {
          if (!label || db.roles.length >= 50 || db.roles.some((r) => r.name === label))
            return fail('Choose a unique role name')
          db.roles.push({ id: id(), name: label, manage: !!m.manage, share: !!m.share })
        } else {
          const target = clients.get(m.id)?.user
          if (!target || target === u || !db.roles.some((r) => r.id === m.role && r.id !== 'owner'))
            return fail('Invalid assignment')
          db.grants[target.uid] = m.role
          if (!role(target).share) {
            target.live = false
            clearViewers(target.id)
          }
        }
        save()
        break
      default:
        return
    }
    state()
  })
}
async function start(destination, onReady) {
  if (fs.existsSync(file) && !fs.existsSync(dir + '/tls.json'))
    throw Error('Missing data/tls.json. Restore the original server certificate.')
  const fresh = !fs.existsSync(file)
  const pem = dir + '/tls.json'
  if (!fs.existsSync(pem)) {
    const { private: key, cert } = await require('selfsigned').generate(
      [{ name: 'commonName', value: 'TS Connect' }],
      {
        keySize: 2048,
        algorithm: 'sha256',
        notAfterDate: new Date(Date.now() + 365 * 86400000 * 3),
      },
    )
    fs.writeFileSync(pem, JSON.stringify({ key, cert }), { mode: 0o600, flag: 'wx' })
  }
  const tls = JSON.parse(fs.readFileSync(pem))
  if (fresh) save()
  if (destination) {
    const path = require('node:path')
    fs.renameSync(path.dirname(dir), destination)
    dir = path.join(destination, 'data')
    file = path.join(dir, 'state.json')
  }
  history = require('./history')(dir)
  const fingerprint = new crypto.X509Certificate(tls.cert).fingerprint256
  const server = https.createServer(tls, (_, res) => res.end('TS Connect'))
  const wss = new WebSocketServer({ server, maxPayload: 2000000 })
  wss.on('connection', connect)
  setInterval(() => {
    for (const s of wss.clients) {
      if (s.readyState !== 1) continue
      if (Date.now() - s.lastSeen >= 75000) s.terminate()
      else s.ping()
    }
  }, 15000).unref()
  const bind = process.env.BIND || '0.0.0.0'
  server.on('error', (err) => {
    throw err
  })
  server.listen(port, bind, () => {
    try {
      fs.writeFileSync(dir + '/fingerprint.txt', fingerprint + '\n')
    } catch (error) {
      console.warn('Use the SHA256 printed below. Could not save fingerprint.txt:', error.message)
    }
    console.log(name, 'TCP', server.address().port, 'SHA256', fingerprint)
    console.log('Server data:', dir)
    console.log(
      'TS Connect Server 0.2.6 | Listening on',
      bind,
      '| Max users:',
      process.env.MAX_USERS || 50,
    )
    const addresses =
      bind === '0.0.0.0'
        ? Object.values(require('node:os').networkInterfaces())
            .flat()
            .filter((n) => n.family === 'IPv4' && !n.internal)
            .map((n) => n.address)
        : [bind]
    for (const ip of addresses) console.log('Network address:', ip + ':' + server.address().port)
    if (!process.env.SERVER_PASSWORD)
      console.log('No join password. Set a password before allowing public connections.')
    if (db.key) console.log('Owner key:', db.key)
    console.log('Keep the owner key private. Press Ctrl+C to stop.')
    onReady?.(wss, server)
  })
}
module.exports = start
if (require.main === module) start()
