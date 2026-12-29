const fs = require('fs'),
  os = require('os'),
  crypto = require('crypto'),
  assert = require('assert/strict'),
  WS = require('ws')
const dir = fs.mkdtempSync(os.tmpdir() + '/tsc-')
const server = require('child_process').spawn(process.execPath, ['server.js'], {
  env: { ...process.env, BIND: '127.0.0.1', PORT: '0', DATA_DIR: dir, SERVER_PASSWORD: '' },
  windowsHide: true,
})
server.stderr.pipe(process.stderr)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
server.stdout.once('data', async (chunk) => {
  const port = chunk.toString().match(/TCP (\d+)/)[1]
  async function login(name) {
    const s = new WS('wss://127.0.0.1:' + port, { rejectUnauthorized: false })
    const keys = crypto.generateKeyPairSync('ed25519')
    s.data = []
    s.act = (t, args = {}) => s.send(JSON.stringify({ t, ...args }))
    s.on('message', (buf, b) => {
      if (b) return s.data.push(buf)
      const m = JSON.parse(buf)
      if (m.t === 'challenge')
        s.act('login', {
          name,
          subscriptions: true,
          password: '',
          pub: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
          sig: crypto.sign(null, Buffer.from(m.nonce), keys.privateKey).toString('base64'),
        })
      if (m.t === 'state') s.state = m
      s.data.push(m)
    })
    for (let i = 0; i < 100 && !s.state; i++) await wait(20)
    assert(s.state)
    return s
  }
  try {
    const a = await login('A'),
      b = await login('B'),
      c = await login('C')
    const d = await login('Observer')
    a.act('live', { value: true })
    await wait(100)
    const frame = (kind) => a.send(Buffer.from([kind, 0, 0, 0, 0, 42]))
    frame(3)
    frame(4)
    await wait(100)
    assert(!b.data.some(Buffer.isBuffer))
    const viewers = () => a.data.filter((m) => m.t === 'viewers').at(-1).count
    assert.equal(viewers(), 0)
    b.act('watch', { id: a.state.me })
    await wait(100)
    frame(2)
    frame(3)
    frame(2)
    frame(4)
    await wait(100)
    assert.deepEqual(
      b.data.filter(Buffer.isBuffer).map((p) => p[0]),
      [3, 2, 4],
    )
    assert.equal(viewers(), 1)
    assert(!d.data.some(Buffer.isBuffer))
    b.act('watch', { id: null })
    await wait(100)
    assert.equal(viewers(), 0)
    frame(3)
    frame(4)
    await wait(100)
    assert.equal(b.data.filter(Buffer.isBuffer).length, 3)
    b.act('watch', { id: a.state.me })
    b.act('join', { id: 'afk' })
    b.act('join', { id: 'lobby' })
    await wait(100)
    frame(3)
    await wait(100)
    assert.equal(b.data.filter(Buffer.isBuffer).length, 3)
    a.act('live', { value: false })
    a.act('live', { value: true })
    c.act('live', { value: true })
    await wait(100)
    for (const stream of [a, c]) d.act('watch', { multi: true, id: stream.state.me })
    await wait(100)
    for (const stream of [a, c]) stream.send(Buffer.from([3, 0, 0, 0, 0, 1]))
    await wait(100)
    assert.equal(d.data.filter(Buffer.isBuffer).length, 2)
    assert.equal(d.state.users.filter((u) => u.viewers === 1).length, 2)
    d.act('watch', { multi: true, leave: true, id: a.state.me })
    await wait(100)
    assert.equal(viewers(), 0)
    assert.equal(d.state.users.find((u) => u.id === c.state.me).viewers, 1)
    a.act('live', { value: false })
    c.act('live', { value: false })
    d.close()
    await wait(100)
    console.log('PASS stream join, isolation, leave and channel switch')
    const key = JSON.parse(fs.readFileSync(dir + '/state.json')).key
    a.act('claim', { key })
    c.act('join', { id: 'afk' })
    await wait(100)
    b.act('claim', { key })
    b.act('create', { name: 'forbidden' })
    a.act('create', { name: 'Allowed', parent: 'one' })
    a.act('role', { name: 'Voice only' })
    await wait(100)
    assert(a.state.rooms.some((r) => r.name === 'Allowed' && r.parent === 'one'))
    assert(!a.state.rooms.some((r) => r.name === 'forbidden'))
    assert.equal(b.data.filter((m) => m.t === 'error').length, 2)
    a.act('assign', { id: b.state.me, role: a.state.roles.at(-1).id })
    await wait(100)
    b.act('live', { value: true })
    b.act('mute', { value: false })
    b.act('chat', { text: 'hello' })
    b.send(Buffer.from([1, 0, 0, 0, 99, 42]))
    b.send(Buffer.from([3, 0, 0, 0, 99, 42]))
    await wait(150)
    assert.equal(a.data.filter(Buffer.isBuffer).length, 1)
    assert.equal(a.data.find(Buffer.isBuffer).readUInt32BE(1), b.state.me)
    assert(a.data.some((m) => m.text === 'hello'))
    assert(!c.data.some((m) => Buffer.isBuffer(m) || m.t === 'chat'))
    assert.equal(JSON.parse(fs.readFileSync(dir + '/state.json')).key, null)
    const peer = c.state.users.find((u) => u.id === c.state.me)
    const target = { id: peer.id, uid: peer.uid }
    b.act('profile', { name: 'New name', image: 'data:image/jpeg;base64,YQ==' })
    b.act('dm', { ...target, text: 'private', name: 'spoofed' })
    b.act('poke', { ...target, text: 'hello there' })
    b.act('dm', { ...target, uid: 'wrong', text: 'stale' })
    await wait(180)
    for (const s of [b, c]) {
      assert(s.data.some((m) => m.t === 'dm' && m.name === 'New name' && m.text === 'private'))
      assert(s.data.some((m) => m.t === 'poke' && m.text === 'hello there'))
      assert(!s.data.some((m) => m.text === 'stale'))
    }
    assert(!a.data.some((m) => ['dm', 'poke'].includes(m.t)))
    assert(a.data.some((m) => m.t === 'avatar' && m.image === 'data:image/jpeg;base64,YQ=='))
    assert(a.state.users.some((u) => u.name === 'New name'))
    const privateKey = 'dm:' + target.uid
    b.act('history', { key: privateKey })
    a.act('history', { key: privateKey })
    a.act('threads')
    c.act('history', { key: 'lobby' })
    c.act('threads')
    b.act('history', { key: 'lobby' })
    await wait(180)
    const page = (s, k) => s.data.find((m) => m.t === 'history' && m.key === k)
    assert.equal(page(b, privateKey).items[0].text, 'private')
    assert.equal(page(a, privateKey).items.length, 0)
    assert.equal(a.data.find((m) => m.t === 'threads').peers.length, 0)
    assert.equal(c.data.find((m) => m.t === 'threads').peers.length, 1)
    assert.equal(page(c, 'lobby'), undefined)
    assert.equal(page(b, 'lobby').items[0].text, 'hello')
    console.log(
      'PASS private history restricted to participants and room history restricted to joined channel',
    )
    b.act('deafen', { value: true })
    await wait(120)
    const bStatus = () => a.state.users.find((u) => u.id === b.state.me)
    assert.equal(bStatus().deafened, true)
    assert.equal(bStatus().muted, true)
    const packets = a.data.filter(Buffer.isBuffer).length
    b.act('mute', { value: false })
    b.send(Buffer.from([1, 0, 0, 0, 0, 9]))
    await wait(90)
    assert.equal(a.data.filter(Buffer.isBuffer).length, packets)
    b.act('join', { id: 'afk' })
    await wait(120)
    assert.equal(bStatus().deafened, true)
    b.act('deafen', { value: false })
    await wait(120)
    assert.equal(bStatus().deafened, false)
    console.log('PASS deafen visibility, room changes and undeafen')
    console.log('PASS profile, avatar, DM and poke isolation, stale recipient check')
    console.log('PASS owner, roles, channels, chat and media isolation')
  } finally {
    server.kill()
  }
})
setTimeout(() => server.kill(), 10000).unref()
