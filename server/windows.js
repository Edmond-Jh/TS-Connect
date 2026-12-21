// Standalone Windows entry point. Keep state next to the executable even
// when launched from a shortcut with a different working directory.
const fs = require('node:fs')
const path = require('node:path')
const { isSea, getAsset } = require('node:sea')
const base = isSea() ? path.dirname(process.execPath) : __dirname
const filename = path.join(base, 'config.json')

function fail(error) {
  const reason =
    error.code === 'EADDRINUSE'
      ? 'TCP port ' +
        error.port +
        ' is already in use. Check for another instance or change port in config.json.'
      : error.message
  console.error('TS Connect Server - Error: ' + reason)
  console.error('Folder: ' + base)
  if (!process.stdin.isTTY) process.exit(1)
  console.error('Press Enter to exit.')
  process.stdin.once('data', () => process.exit(1))
}

if (isSea() && process.argv.includes('--licenses')) {
  console.log(getAsset('licenses', 'utf8'))
} else {
  process.once('uncaughtException', fail)
  const defaults = { name: 'TS Connect', bind: '0.0.0.0', port: 11000, password: '', maxUsers: 50 }
  if (!fs.existsSync(filename)) {
    fs.writeFileSync(filename, JSON.stringify(defaults, null, 2), { flag: 'wx' })
  }
  const cfg = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''))
  if (
    !Number.isInteger(cfg.port) ||
    cfg.port < 1 ||
    cfg.port > 65535 ||
    typeof cfg.name !== 'string' ||
    !cfg.name.trim() ||
    typeof cfg.password !== 'string' ||
    typeof cfg.bind !== 'string' ||
    !require('node:net').isIP(cfg.bind) ||
    !Number.isInteger(cfg.maxUsers) ||
    cfg.maxUsers < 1
  ) {
    throw new Error('Invalid config.json. Check name, bind IP, port, password and maxUsers.')
  }
  process.title = 'TS Connect Server'
  Object.assign(process.env, {
    SERVER_NAME: cfg.name,
    BIND: process.argv.includes('--local') ? '127.0.0.1' : cfg.bind,
    PORT: String(cfg.port),
    MAX_USERS: String(cfg.maxUsers),
    SERVER_PASSWORD: cfg.password,
    DATA_DIR: path.join(base, 'data'),
  })
  require('./server.js')
}
