const code = require('./keys')
module.exports = function (ipc, emit) {
  let timer, read
  ipc.handle('bindings', (_, bindings) => {
    clearInterval(timer)
    const actions = ['ptt', 'mute', 'deafen', 'stop'].filter((k) => bindings[k])
    if (!actions.length) return true
    if (!read)
      read = require('koffi').load('user32.dll').func('short __stdcall GetAsyncKeyState(int)')
    const keys = actions.map((action) => {
      const codes = bindings[action].split('+').map(code)
      if (codes.some((v) => !Number.isInteger(v)) || codes.length > 4)
        throw Error('Unsupported key')
      return { action, codes, held: null }
    })
    timer = setInterval(() => {
      for (const k of keys) {
        const held = (v) => !!(read(v) & 0x8000)
        const down =
          k.codes.every(held) && [16, 17, 18].every((v) => k.codes.includes(v) || !held(v))
        if (k.held !== null && down !== k.held) emit('shortcut', { action: k.action, down })
        k.held = down
      }
    }, 20)
    return true
  })
}
