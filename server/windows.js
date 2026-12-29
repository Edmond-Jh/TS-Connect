const fs = require('node:fs')
const path = require('node:path')
const { isSea, getAsset } = require('node:sea')
const executableDir = isSea() ? path.dirname(process.execPath) : __dirname
const base = process.env.TS_CONNECT_HOME
  ? path.resolve(process.env.TS_CONNECT_HOME)
  : path.join(process.env.LOCALAPPDATA || require('node:os').homedir(), 'TS Connect Server')
const required = ['config.json', 'data/state.json', 'data/tls.json']
function validate(dir) {
  for (const name of required) {
    if (!fs.existsSync(path.join(dir, name)))
      throw new Error('Missing ' + name + ' in ' + dir + '. Restore your backup before starting.')
  }
}
async function prepare() {
  if (fs.existsSync(base)) {
    validate(base)
    return
  }
  let source = executableDir
  if (
    !required.some((name) => fs.existsSync(path.join(source, name))) &&
    !fs.existsSync(path.join(source, 'data'))
  ) {
    if (process.argv.includes('--new')) source = null
    else {
      console.log(
        'First setup. Upgrading? Stop the old server and enter the folder containing config.json and data.',
      )
      const rl = require('node:readline/promises').createInterface({
        input: process.stdin,
        output: process.stdout,
      })
      try {
        const answer = (await rl.question('Old server folder (or type NEW for a new identity): '))
          .trim()
          .replace(/^"|"$/g, '')
        if (!answer) throw new Error('Setup cancelled.')
        source = answer === 'NEW' ? null : path.resolve(answer)
      } finally {
        rl.close()
      }
    }
  }
  if (source) validate(source)
  fs.mkdirSync(path.dirname(base), { recursive: true })
  const staging = fs.mkdtempSync(base + '.setup-')
  if (source) {
    for (const name of [...required, 'data/history.sqlite']) {
      const file = path.join(source, name)
      if (!fs.existsSync(file)) continue
      const dest = path.join(staging, name)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL)
    }
    fs.renameSync(staging, base)
  } else {
    // Only publish a complete new profile once TLS and state are on disk.
    return staging
  }
}

function fail(error) {
  const reason =
    error.code === 'EADDRINUSE'
      ? 'TCP port ' +
        error.port +
        ' is already in use. Check for another instance or change port in config.json.'
      : error.message
  console.error('TS Connect Server - Error: ' + reason)
  console.error('Folder: ' + base)
  if (process.argv.includes('--server-updated') || !process.stdin.isTTY) process.exit(1)
  console.error('Press Enter to exit.')
  process.stdin.once('data', () => process.exit(1))
}

const updater = require('./windows-update')
if (isSea() && process.argv.includes('--stage-server')) {
  updater.replace().catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
} else if (isSea() && process.argv.includes('--licenses')) {
  console.log(getAsset('licenses', 'utf8'))
} else {
  process.once('uncaughtException', fail)
  prepare()
    .then((staging) => {
      const profile = staging || base
      const config = path.join(profile, 'config.json')
      const defaults = {
        name: 'TS Connect',
        bind: '0.0.0.0',
        port: 11000,
        password: '',
        maxUsers: 50,
        autoUpdate: true,
      }
      if (staging) {
        fs.writeFileSync(config, JSON.stringify(defaults, null, 2), { flag: 'wx' })
      }
      const cfg = JSON.parse(fs.readFileSync(config, 'utf8').replace(/^\uFEFF/, ''))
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
        DATA_DIR: path.join(profile, 'data'),
      })
      return require('./server.js')(staging ? base : undefined, (wss, server) => {
        if (process.argv.includes('--server-updated')) process.send?.('listening')
        if (
          isSea() &&
          cfg.autoUpdate !== false &&
          !process.argv.includes('--local') &&
          !process.argv.includes('--no-update')
        ) {
          updater.schedule(() => {
            server.close()
            for (const socket of wss.clients) socket.close(1012, 'Server updating')
          })
        }
      })
    })
    .catch(fail)
}
