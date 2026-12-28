const fs = require('fs'),
  path = require('path'),
  os = require('os')
const assert = require('node:assert/strict'),
  crypto = require('crypto')
const { spawn } = require('child_process'),
  WS = require('ws')
const { once } = require('events')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'TS Connect Test '))
const dir = path.join(root, 'profile')
let exe = path.join(root, 'TS-Connect-Server.exe')
fs.copyFileSync(path.join(__dirname, 'out/TS-Connect-Server.exe'), exe)
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f)))
const keys = crypto.generateKeyPairSync('ed25519')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let proc, fingerprint
async function launch(first) {
  proc = spawn(exe, ['--local', '--new'], {
    cwd: os.tmpdir(),
    env: { TS_CONNECT_HOME: dir, SystemRoot: process.env.SystemRoot, Path: '' },
    windowsHide: true,
  })
  let log = ''
  proc.stdout.on('data', (d) => (log += d))
  proc.stderr.pipe(process.stderr)
  for (let i = 0; i < 200 && proc.exitCode === null && !log.includes('Ctrl+C'); i++) await wait(50)
  assert(log.includes('TCP 11000') && log.includes('127.0.0.1:11000'))
  assert.equal(read('config.json').port, 11000)
  assert.equal(log.includes('Owner key:'), first)
  const fp = new crypto.X509Certificate(read('data/tls.json').cert).fingerprint256
  assert(log.includes(fp))
  assert.equal(fs.readFileSync(path.join(dir, 'data/fingerprint.txt'), 'utf8').trim(), fp)
  if (first) fingerprint = fp
  else assert.equal(fp, fingerprint)
  const ws = new WS('wss://127.0.0.1:11000', { rejectUnauthorized: false, handshakeTimeout: 4000 })
  const [message] = await once(ws, 'message')
  assert.equal(ws._socket.getPeerCertificate().fingerprint256, fp)
  const send = async (m) => {
    const data = once(ws, 'message', { signal: AbortSignal.timeout(3000) })
    ws.send(JSON.stringify(m))
    return JSON.parse((await data)[0])
  }
  const state = await send({
    t: 'login',
    name: 'Test',
    resumeRoom: first ? 'missing' : 'two',
    password: first ? '' : 'test-only',
    pub: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sig: crypto
      .sign(null, Buffer.from(JSON.parse(message).nonce), keys.privateKey)
      .toString('base64'),
  })
  if (first) {
    assert.equal(state.users[0].room, 'lobby')
    const owner = await send({ t: 'claim', key: read('data/state.json').key })
    assert.equal(owner.users[0].role, 'owner')
    await send({ t: 'create', name: 'Persistent' })
    await send({ t: 'join', id: 'two' })
    await send({ t: 'chat', text: 'Survives restart' })
  } else {
    assert.equal(state.users[0].room, 'two')
    assert(state.users[0].muted && !state.users[0].live)
    const saved = await send({ t: 'history', key: 'two' })
    assert.equal(saved.items[0].text, 'Survives restart')
    assert.equal(state.name, 'Restart Test')
    assert.equal(state.users[0].role, 'owner')
    assert(state.rooms.some((r) => r.name === 'Persistent'))
  }
  ws.close()
  await once(ws, 'close')
  const exited = once(proc, 'exit')
  proc.kill()
  await exited
}
async function test() {
  await launch(true)
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({ ...read('config.json'), name: 'Restart Test', password: 'test-only' }),
  )
  exe = path.join(root, 'new-folder', 'Server-Updated.exe')
  fs.mkdirSync(path.dirname(exe))
  fs.copyFileSync(path.join(__dirname, 'out/TS-Connect-Server.exe'), exe)
  await launch(false)
  console.log(
    'PASS single EXE, empty PATH, port 11000, config, login, owner, channel and TLS persistence',
  )
  for (const file of [
    'data/tls.json',
    'data/fingerprint.txt',
    'data/state.json',
    'config.json',
    'data/history.sqlite',
  ])
    fs.unlinkSync(path.join(dir, file))
  fs.rmdirSync(path.join(dir, 'data'))
  fs.rmdirSync(dir)
  fs.unlinkSync(exe)
  fs.rmdirSync(path.dirname(exe))
  fs.unlinkSync(path.join(root, 'TS-Connect-Server.exe'))
  fs.rmdirSync(root)
}
test().catch((error) => {
  proc?.kill()
  console.error(error)
  process.exitCode = 1
})
