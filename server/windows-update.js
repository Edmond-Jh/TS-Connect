const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { pipeline } = require('node:stream/promises')
const { Transform } = require('node:stream')
const { setTimeout: wait } = require('node:timers/promises')
const version = require('./package.json').version
const repo = 'Edmond-Jh/TS-Connect'
function select(info, current = version) {
  if (info.draft || info.prerelease || !/^v\d+\.\d+\.\d+$/.test(info.tag_name)) return
  const next = info.tag_name.slice(1)
  const diff = next
    .split('.')
    .map((n, i) => Number(n) - Number(current.split('.')[i]))
    .find((n) => n !== 0)
  if (!(diff > 0)) return
  const name = 'TS-Connect-Server-' + next + '.exe'
  const asset = info.assets.find((a) => a.name === name && a.state === 'uploaded')
  if (
    !asset ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > 300000000
  )
    throw Error('Missing verified server executable')
  return {
    next,
    url: 'https://github.com/' + repo + '/releases/download/v' + next + '/' + name,
    size: asset.size,
    digest: asset.digest.slice(7),
  }
}
async function hash(file) {
  const h = crypto.createHash('sha256')
  for await (const part of fs.createReadStream(file)) h.update(part)
  return h.digest('hex')
}
async function stage(update, target) {
  const file = target + '.next-' + crypto.randomUUID() + '.exe'
  const res = await fetch(update.url, { signal: AbortSignal.timeout(900000) })
  if (!res.ok || !res.url.startsWith('https://')) throw Error('Server download failed')
  let size = 0
  try {
    await pipeline(
      res.body,
      new Transform({
        transform(chunk, _, done) {
          size += chunk.length
          if (size > update.size) return done(Error('Unexpected download size'))
          done(null, chunk)
        },
      }),
      fs.createWriteStream(file, { flags: 'wx' }),
    )
    if (size !== update.size || (await hash(file)) !== update.digest)
      throw Error('Server download verification failed')
    return file
  } catch (e) {
    try {
      fs.unlinkSync(file)
    } catch {}
    throw e
  }
}
const childOptions = {
  detached: true,
  stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  windowsHide: false,
}
function handoff(file, stop) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, ['--stage-server'], childOptions)
    const timeout = setTimeout(() => {
      child.kill()
      reject(Error('Update helper timeout'))
    }, 30000)
    child.on('error', (e) => {
      clearTimeout(timeout)
      reject(e)
    })
    child.on('exit', () => {
      clearTimeout(timeout)
      reject(Error('Update helper closed'))
    })
    child.once('message', (msg) => {
      clearTimeout(timeout)
      if (msg !== 'prepared') {
        child.disconnect()
        reject(Error('Unexpected helper response'))
        return
      }
      child.send('install', (error) => {
        if (error) return reject(error)
        stop()
        setTimeout(() => process.exit(0), 200)
      })
    })
  })
}
async function move(from, to) {
  for (let n = 0; ; n++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (e) {
      if (n >= 120) throw e
      await wait(200)
    }
  }
}
async function replace() {
  const target = process.execPath.replace(/\.next-[0-9a-f-]{36}\.exe$/i, '')
  if (target === process.execPath || !process.send || !/\.exe$/i.test(target))
    throw Error('Invalid staging path')
  const fresh = target + '.install-' + crypto.randomUUID()
  await fs.promises.copyFile(process.execPath, fresh, fs.constants.COPYFILE_EXCL)
  if ((await hash(fresh)) !== (await hash(process.execPath))) throw Error('Staging failed')
  if (!process.connected) return
  const go = await new Promise((resolve) => {
    process.once('message', (m) => resolve(m === 'install'))
    process.once('disconnect', () => resolve(false))
    process.send('prepared')
  })
  if (!go) {
    fs.unlinkSync(fresh)
    return
  }
  if (process.connected) process.disconnect()
  const backup = target + '.previous-' + Date.now()
  let moved = false,
    installed = false
  try {
    await move(target, backup)
    moved = true
    await move(fresh, target)
    installed = true
    const next = spawn(target, ['--server-updated'], childOptions)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (next.connected) next.kill()
      }, 60000)
      next.once('disconnect', () => clearTimeout(timer))
      next.once('message', (m) => {
        if (m === 'listening') {
          clearTimeout(timer)
          resolve()
        }
      })
      next.once('error', (e) => {
        clearTimeout(timer)
        reject(e)
      })
      next.once('exit', () => reject(Error('Server startup failed')))
    })
    if (next.connected) next.disconnect()
    next.unref()
  } catch (e) {
    console.error('Restoring previous server:', e.message)
    if (installed) await move(target, fresh)
    if (moved) await move(backup, target)
    spawn(target, ['--no-update'], { detached: true, stdio: 'inherit' }).unref()
  }
}
function schedule(stop) {
  let busy = false
  async function check() {
    if (busy) return
    busy = true
    try {
      const res = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
        headers: { 'User-Agent': 'TS-Connect-Server' },
        signal: AbortSignal.timeout(25000),
      })
      if (!res.ok) throw Error('GitHub unavailable')
      const update = select(await res.json())
      if (!update) return
      const file = await stage(update, process.execPath)
      console.log('Verified server ' + update.next + '. Preparing restart.')
      await handoff(file, stop)
    } catch (e) {
      console.warn('Update check:', e.message)
    } finally {
      busy = false
    }
  }
  setTimeout(check, 30000).unref()
  setInterval(check, 10 * 60000).unref()
}
module.exports = { schedule, replace, stage, select, handoff }
