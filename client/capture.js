const { spawn } = require('node:child_process')
const path = require('node:path')
const { app, desktopCapturer } = require('electron')

module.exports = (ipc, emit) => {
  let current,
    request = 0
  function stop() {
    request++
    const child = current
    current = null
    child?.kill()
  }
  app.on('before-quit', stop)
  ipc.on('stop-audio', stop)
  ipc.handle('start-audio', async (event, id) => {
    stop()
    const ticket = request
    if (process.platform !== 'win32' || Number(require('node:os').release().split('.')[2]) < 20348)
      throw Error('App audio requires Windows build 20348 or later. Share without sound instead.')
    let pid = process.pid
    if (id !== 'other-apps') {
      const source = (
        await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: 0, height: 0 },
        })
      ).find((v) => v.id === id)
      if (!source) throw Error('Choose an open window to share its sound.')
      const getPid = require('koffi')
        .load('user32.dll')
        .func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, _Out_ uint32_t *)')
      const result = [0]
      getPid(Number(source.id.split(':')[1]), result)
      pid = result[0]
      if (!pid || pid === process.pid) throw Error('Select a media app outside TS Connect.')
    }
    if (ticket !== request || event.sender.isDestroyed()) throw Error('Sharing cancelled.')
    const child = (current = spawn(
      path.join(__dirname, 'ProcessAudio.exe'),
      [id === 'other-apps' ? 'exclude' : 'include', String(pid)],
      { windowsHide: true },
    ))
    const cleanup = () => {
      if (current === child) stop()
    }
    event.sender.once('destroyed', cleanup)
    return new Promise((resolve, reject) => {
      let ready = false,
        pending = Buffer.alloc(0)
      const timer = setTimeout(() => child.kill(), 8000)
      child.stderr.once('data', (bytes) => {
        if (bytes.toString().trim() !== 'ready' || current !== child) return
        clearTimeout(timer)
        ready = true
        resolve(true)
      })
      child.stdout.on('data', (bytes) => {
        if (current !== child || !ready) return
        pending = Buffer.concat([pending, bytes])
        // 960 stereo samples, one 20 ms Opus frame.
        while (pending.length >= 3840) {
          emit('screen-pcm', pending.subarray(0, 3840))
          pending = pending.subarray(3840)
        }
      })
      child.on('error', () => child.kill())
      child.once('close', () => {
        clearTimeout(timer)
        event.sender.off('destroyed', cleanup)
        if (!ready)
          reject(
            Error('Could not isolate app audio. Check the audio helper or share without sound.'),
          )
        if (current !== child) return
        current = null
        if (ready) emit('audio-ended')
      })
    })
  })
}
