const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { Transform } = require('node:stream')
const { spawn } = require('node:child_process')
const repo = 'Edmond-Jh/TS-Connect'
function candidate(info, current) {
  if (info.draft || info.prerelease || !/^v\d+\.\d+\.\d+$/.test(info.tag_name)) return null
  const version = info.tag_name.slice(1)
  const old = current.split('.').map(Number)
  const diff = version
    .split('.')
    .map((n, i) => Number(n) - old[i])
    .find((n) => n !== 0)
  if (!(diff > 0)) return null
  const file = 'TS-Connect-Client-' + version + '-Windows-x64.zip'
  const asset = info.assets.find((a) => a.name === file && a.state === 'uploaded')
  if (
    !asset ||
    !/^sha256:[0-9a-f]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 500000000
  )
    throw Error('Missing verified Windows package')
  return {
    version,
    size: asset.size,
    digest: asset.digest,
    url: 'https://github.com/' + repo + '/releases/download/v' + version + '/' + file,
  }
}
async function download(update, dir, progress) {
  const res = await fetch(update.url, { signal: AbortSignal.timeout(900000) })
  if (!res.ok || !res.url.startsWith('https://')) throw Error('Download failed')
  const hash = crypto.createHash('sha256')
  let bytes = 0,
    last = -1
  const check = new Transform({
    transform(chunk, _, done) {
      bytes += chunk.length
      if (bytes > update.size) return done(Error('Size mismatch'))
      hash.update(chunk)
      const percent = Math.floor((100 * bytes) / update.size)
      if (last !== percent) {
        last = percent
        progress(percent)
      }
      done(null, chunk)
    },
  })
  await pipeline(
    res.body,
    check,
    fs.createWriteStream(path.join(dir, 'update.zip'), { flags: 'wx' }),
  )
  if (bytes !== update.size || 'sha256:' + hash.digest('hex') !== update.digest)
    throw Error('Package verification failed')
}
function register(ipc, win, emit) {
  const { app, dialog } = require('electron')
  let pending,
    busy = false,
    checking
  ipc.handle('updates', async () => {
    if (busy) return { busy: true }
    if (!checking)
      checking = (async () => {
        try {
          const res = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
            headers: { 'User-Agent': 'TS-Connect-Windows' },
            signal: AbortSignal.timeout(15000),
          })
          if (!res.ok) throw Error('Release unavailable')
          pending = candidate(await res.json(), app.getVersion())
          return pending ? { version: pending.version, size: pending.size } : { current: true }
        } catch {
          return { error: true }
        } finally {
          checking = null
        }
      })()
    return checking
  })
  ipc.handle('install', async (_, version) => {
    const update = pending
    if (!update || busy || version !== update.version) return 'Check for updates again.'
    if (!app.isPackaged || path.basename(process.execPath) !== 'TS Connect.exe')
      return 'Use the portable Windows release to install updates.'
    busy = true
    const base = path.dirname(process.execPath)
    try {
      const answer = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'Update TS Connect',
        message: 'Download and install TS Connect ' + version + '?',
        detail:
          'The client will disconnect and restart after verification. The previous application folder stays beside the new one. Your profile is kept.',
        buttons: ['Cancel', 'Update and restart'],
        defaultId: 0,
        cancelId: 0,
      })
      if (answer.response !== 1) return ''
      const dir = await fs.promises.mkdtemp(path.join(path.dirname(base), '.ts-update-'))
      const helper = path.join(dir, 'Update.exe')
      await fs.promises.copyFile(path.join(__dirname, 'Update.exe'), helper)
      await download(update, dir, (n) => emit('update-progress', n))
      await new Promise((resolve, reject) => {
        const child = spawn(helper, [String(process.pid), base, update.digest.slice(7), version], {
          cwd: dir,
          windowsHide: true,
          detached: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        })
        child.once('error', reject)
        child.once('exit', () => reject(Error('Staging failed')))
        let result = ''
        child.stdout.on('data', (data) => {
          result += data
          if (result.includes('READY')) {
            child.stdout.destroy()
            child.unref()
            resolve()
          }
        })
      })
      app.quit()
      return ''
    } catch {
      return 'Update failed. Check free space, folder permissions and network. Your current client is unchanged.'
    } finally {
      busy = false
    }
  })
}
module.exports = { candidate, download, register }
