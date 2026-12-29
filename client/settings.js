const profileKeys = ['preferences', 'last', 'books', 'mix', 'nick', 'device', 'fit']
const restored = bridge.readProfile()
for (const key of profileKeys) {
  if (['preferences', 'books', 'mix'].includes(key)) {
    try {
      if (localStorage[key]) JSON.parse(localStorage[key])
    } catch {
      localStorage.removeItem(key)
    }
  }
  if (localStorage[key] === undefined && typeof restored[key] === 'string')
    localStorage[key] = restored[key]
}
function backupProfile() {
  if (!localStorage.preferences) return false
  const snapshot = Object.fromEntries(
    profileKeys.filter((k) => localStorage[k] !== undefined).map((k) => [k, localStorage[k]]),
  )
  if (bridge.backup(snapshot)) return true
  notice('Could not back up settings. Check your Windows profile folder.')
  return false
}
const prefs = {
  name: localStorage.nick || '',
  image: '',
  input: localStorage.device || '',
  output: '',
  inputGain: 100,
  outputGain: 100,
  notifications: true,
  echo: true,
  noise: true,
  enhanced: false,
  gate: -54,
  agc: true,
  mode: 'open',
  ptt: 'KeyV',
  mute: '',
  deafen: '',
  stop: '',
  ...JSON.parse(localStorage.preferences || '{}'),
}
const avatarCache = new Map()
let hardMute = false,
  pttDown = false,
  settingKeys = false,
  requestOn = false
function avatar(u) {
  const image = u === me() ? prefs.image : avatarCache.get(u.id)
  return image && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(image)
    ? '<img class="avatar" alt="" src="' + image + '">'
    : '<span class="avatar">' + esc(Array.from(u.name)[0]?.toUpperCase()) + '</span>'
}
function publish() {
  if (state?.protocol >= 2) send({ t: 'profile', name: prefs.name, image: prefs.image })
}
function avatarView(image) {
  $('photo').innerHTML = image
    ? '<img class="avatar" src="' + image + '" alt="">'
    : '<span class="avatar">' +
      esc(Array.from($('form').elements.name.value.trim())[0]?.toUpperCase() || '?') +
      '</span>'
}
async function resizePhoto(file) {
  if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12 * 1024 * 1024)
    throw Error('Choose a JPG, PNG or WebP under 12 MB.')
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas'),
    len = Math.min(bitmap.width, bitmap.height)
  canvas.width = canvas.height = 96
  canvas
    .getContext('2d')
    .drawImage(bitmap, (bitmap.width - len) / 2, (bitmap.height - len) / 2, len, len, 0, 0, 96, 96)
  bitmap.close()
  const data = canvas.toDataURL('image/jpeg', 0.78)
  if (data.length > 16000) throw Error('Try a smaller image.')
  return data
}
function range(label, k, v) {
  return (
    '<label class="meter">' +
    esc(label) +
    '<output id="' +
    k +
    'Value">' +
    v +
    '%</output></label><input type="range" min="0" max="200" name="' +
    k +
    '" value="' +
    v +
    '">'
  )
}
function wireRange(k, fn = () => {}) {
  const slider = $('form').elements[k]
  slider.oninput = () => {
    $(k + 'Value').textContent = slider.value + '%'
    fn(+slider.value)
  }
}
function switchMic(on) {
  if (deaf && on) return
  requestOn = on
  if (!on) {
    media.stopMic()
    if (state) send({ t: 'mute', value: true })
    return
  }
  if (!state) return
  media.startMic().catch((e) => {
    switchMic(false)
    notice(e.message)
  })
}
function refreshMic() {
  const ptt = prefs.mode === 'ptt'
  $('mic').innerHTML = deaf
    ? btn('mic-off', 'Deafened')
    : ptt
      ? btn(
          hardMute ? 'mic-off' : 'mic',
          hardMute ? 'Enable PTT' : pttDown ? 'Talking' : 'PTT · ' + pretty(prefs.ptt),
        )
      : state && !me().muted
        ? btn('mic', 'Mute')
        : btn('mic-off', 'Unmute')
  $('mic').title = ptt ? 'Toggle push-to-talk availability' : 'Toggle microphone'
  $('mic').className =
    state && (deaf || (ptt ? hardMute : me().muted))
      ? 'danger'
      : ptt && pttDown && !hardMute
        ? 'primary'
        : ''
}
function toggleMic() {
  if (deaf) return notice('Undeafen to use your microphone.')
  if (!state) return
  if (prefs.mode === 'ptt') {
    hardMute = !hardMute
    if (hardMute) switchMic(false)
    refreshMic()
  } else switchMic(!requestOn)
}
function releaseTalk() {
  if (pttDown) {
    pttDown = false
    switchMic(false)
    refreshMic()
  }
}
function shortcut({ action, down }) {
  if (!state) return
  if (action === 'ptt' && !down) return releaseTalk()
  if (
    !down ||
    settingKeys ||
    dialog.open ||
    (document.hasFocus() && document.activeElement?.matches('input,select,textarea'))
  )
    return
  if (action === 'ptt' && prefs.mode === 'ptt' && !hardMute && !deaf) {
    pttDown = true
    switchMic(true)
    refreshMic()
  }
  if (action === 'mute') toggleMic()
  if (action === 'deafen') $('ears').click()
  if (action === 'stop' && me().live) $('share').click()
}
async function bindKeys() {
  try {
    await controls.bindings(
      state && !settingKeys
        ? {
            ptt: prefs.mode === 'ptt' ? prefs.ptt : '',
            mute: prefs.mute,
            deafen: prefs.deafen,
            stop: prefs.stop,
          }
        : {},
    )
  } catch {
    notice('Windows shortcuts unavailable. Check the client installation.')
  }
}
function pretty(code) {
  if (code === 'Shift+Equal') return '+ (Shift + =)'
  const labels = {
    Equal: '=',
    NumpadAdd: 'Num +',
    NumpadSubtract: 'Num −',
    NumpadMultiply: 'Num ×',
    NumpadDivide: 'Num /',
    NumpadDecimal: 'Num .',
    Minus: '−',
    Slash: '/',
    Semicolon: ';',
    Comma: ',',
    Period: '.',
    Quote: "'",
    Backquote: '`',
    BracketLeft: '[',
    BracketRight: ']',
  }
  return (
    code
      .split('+')
      .map((k) => labels[k] || k.replace(/Key(?=[A-Z])|Digit/g, ''))
      .join(' + ') || 'Not set'
  )
}
function setup(first = false, section = 'Profile') {
  releaseTalk()
  settingKeys = true
  bindKeys()
  const keys = {
    ptt: 'Push to talk',
    mute: 'Toggle mute',
    deafen: 'Toggle deafen',
    stop: 'Stop sharing',
  }
  const bindings = { ...prefs }
  let photo = prefs.image
  const tabs = first ? ['Profile'] : ['Profile', 'Audio', 'Keybinds']
  const record = (k) =>
    '<div class="binding"><span>' +
    keys[k] +
    '</span><button type="button" class="listen" id="' +
    k +
    'Key">' +
    esc(pretty(prefs[k])) +
    '</button><button type="button" id="' +
    k +
    'Clear" title="Clear shortcut">×</button></div>'
  const profile =
    '<div class="profile"><div id="photo"></div><div><button id="pick" type="button">Choose avatar</button><button type="button" id="removePhoto">Use initial</button><input hidden type="file" id="upload" accept="image/png,image/jpeg,image/webp"></div></div>' +
    input(
      'Nickname',
      'name',
      prefs.name,
      'text',
      'required maxlength="32" placeholder="How should others see you?"',
    ) +
    '<p class="hint">Your profile appears on every server you join.</p>' +
    check('Windows notifications for private messages', 'notifications', prefs.notifications)
  const audio =
    '<div class="grid"><div><label>Microphone</label><select name="input"></select>' +
    range('Input level', 'inputGain', prefs.inputGain) +
    '</div><div><label>Playback device</label><select name="output"></select>' +
    range('Output level', 'outputGain', prefs.outputGain) +
    '</div></div>' +
    '<div class="pair"><button type="button" id="refreshDevices">Refresh devices</button><button type="button" id="testTone">Test current output</button></div>' +
    '<label>Transmission mode</label><select name="mode"><option value="open">Open mic</option><option value="ptt">Push to talk</option></select>' +
    record('ptt') +
    '<label>Noise suppression</label><select name="denoise"><option value="off">Off</option><option value="standard">Standard · low CPU</option><option value="strong">Enhanced · RNNoise + low-cut filter</option></select>' +
    '<label class="meter">Noise gate <output id="gateValue"></output></label><input type="range" min="-70" max="-25" name="gate" value="' +
    prefs.gate +
    '">' +
    '<p class="hint">Move right to block quiet background sounds. Move left if words get cut off. Far left disables the gate.</p>' +
    '<div class="checks">' +
    check('Echo cancellation', 'echo', prefs.echo) +
    check('Automatic gain', 'agc', prefs.agc) +
    '</div><p class="hint">Open mic turns on when you connect. Hold the assigned key to talk in PTT mode.</p>'
  const keyPage =
    record('mute') +
    record('deafen') +
    record('stop') +
    '<p class="hint">Click a shortcut, then press a key or combination. Num + and Shift + = are separate bindings. These keys also work in the background. Set Push to talk in Audio.</p>'
  const layouts = { Profile: profile, Audio: audio, Keybinds: keyPage }
  const body =
    (first
      ? ''
      : '<div class="settingsTabs">' +
        tabs.map((t) => '<button type="button" id="tab' + t + '">' + t + '</button>').join('') +
        '</div>') +
    tabs.map((t) => '<section id="page' + t + '">' + layouts[t] + '</section>').join('') +
    '<div role="alert" id="formError"></div>'
  modal(
    first ? 'Welcome to TS Connect' : 'Settings',
    body,
    first ? 'Create profile' : 'Save changes',
    () => {},
  )
  dialog.classList.add('settings')
  const form = $('form'),
    f = form.elements
  const error = (text) => ($('formError').textContent = text)
  function page(t) {
    for (const name of tabs) {
      $('page' + name).hidden = name !== t
      $('tab' + name)?.classList.toggle('selected', t === name)
    }
    $('fields').scrollTop = 0
  }
  page(section)
  form.noValidate = true
  if (first) {
    $('cancel').hidden = true
    dialog.oncancel = (e) => e.preventDefault()
  }
  dialog.addEventListener(
    'close',
    () => {
      dialog.classList.remove('settings')
      dialog.oncancel = null
      form.noValidate = false
      $('cancel').hidden = false
      settingKeys = false
      bindKeys()
    },
    { once: true },
  )
  $('pick').onclick = () => $('upload').click()
  $('removePhoto').onclick = () => {
    photo = ''
    avatarView(photo)
  }
  f.name.oninput = () => avatarView(photo)
  avatarView(photo)
  $('upload').onchange = async (e) => {
    $('ok').disabled = true
    try {
      photo = await resizePhoto(e.target.files[0])
      avatarView(photo)
      error('')
    } catch (e) {
      error(e.message)
    } finally {
      $('ok').disabled = false
    }
  }
  if (!first) {
    for (const t of tabs) $('tab' + t).onclick = () => page(t)
    for (const k of Object.keys(keys)) {
      const b = $(k + 'Key')
      b.onclick = () => {
        b.focus()
        b.textContent = 'Press a key…'
      }
      b.onblur = () => (b.textContent = pretty(bindings[k]))
      b.onkeydown = (e) => {
        if (e.code === 'Escape') {
          e.preventDefault()
          b.blur()
          return
        }
        e.preventDefault()
        if (e.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return
        if (!keyCode(e.code) || e.metaKey)
          return error('Unsupported shortcut. Try Num +, Shift + =, punctuation or a function key.')
        bindings[k] = [
          e.ctrlKey ? 'Ctrl' : '',
          e.shiftKey ? 'Shift' : '',
          e.altKey ? 'Alt' : '',
          e.code,
        ]
          .filter(Boolean)
          .join('+')
        error('')
        b.blur()
      }
      $(k + 'Clear').onclick = () => {
        bindings[k] = ''
        b.textContent = 'Not set'
      }
    }
    f.mode.value = prefs.mode
    f.denoise.value = prefs.enhanced ? 'strong' : prefs.noise ? 'standard' : 'off'
    f.gate.oninput = () =>
      ($('gateValue').textContent = Number(f.gate.value) <= -70 ? 'Off' : f.gate.value + ' dB')
    f.gate.oninput()
    wireRange('inputGain')
    wireRange('outputGain')
    for (const k of ['input', 'output'])
      f[k].add(new Option(prefs[k] ? 'Saved device' : 'System default', prefs[k]))
    const audioPanel = $('pageAudio')
    async function devices(access) {
      try {
        if (access) {
          const test = await navigator.mediaDevices.getUserMedia({ audio: true })
          test.getTracks().forEach((t) => t.stop())
        }
        const list = await navigator.mediaDevices.enumerateDevices()
        if ($('pageAudio') !== audioPanel) return
        for (const k of ['input', 'output']) {
          const select = f[k],
            previous = select.value
          select.replaceChildren(new Option('System default', ''))
          for (const d of list.filter(
            (d) => d.kind === 'audio' + k && d.deviceId && d.deviceId !== 'default',
          ))
            select.add(new Option(d.label || k + ' ' + select.options.length, d.deviceId))
          if (previous && ![...select.options].some((o) => o.value === previous))
            select.add(new Option('Previously selected device', previous))
          select.value = previous
        }
      } catch (e) {
        error(e.message)
      }
    }
    devices(false)
    $('refreshDevices').onclick = () => devices(true)
    $('testTone').textContent = 'Test selected output'
    $('testTone').onclick = async () => {
      const ctx = new AudioContext()
      try {
        await ctx.resume()
        if (f.output.value) await ctx.setSinkId(f.output.value)
        const tone = ctx.createOscillator(),
          gain = ctx.createGain()
        tone.connect(gain)
        gain.connect(ctx.destination)
        gain.gain.value = Number(f.outputGain.value) * 0.001
        tone.start()
        tone.stop(ctx.currentTime + 0.4)
        tone.onended = () => ctx.close()
      } catch (e) {
        ctx.close()
        error(e.message)
      }
    }
  }
  form.onsubmit = async (e) => {
    e.preventDefault()
    const v = Object.fromEntries(new FormData(form))
    if (!v.name.trim()) {
      page('Profile')
      return error('Enter a nickname.')
    }
    const next = { ...prefs, name: v.name.trim(), image: photo, notifications: !!v.notifications }
    if (!first) {
      if (v.mode === 'ptt' && !bindings.ptt) {
        page('Audio')
        return error('Set a push-to-talk key.')
      }
      const used = Object.keys(keys)
        .map((k) => bindings[k])
        .filter(Boolean)
      if (new Set(used).size !== used.length) return error('Each shortcut must be unique.')
      for (const k of Object.keys(keys)) next[k] = bindings[k]
      for (const k of ['input', 'output', 'mode']) next[k] = v[k] ?? prefs[k]
      for (const k of ['inputGain', 'outputGain']) next[k] = Number(v[k])
      next.enhanced = v.denoise === 'strong'
      next.noise = v.denoise !== 'off'
      next.gate = Number(v.gate)
      for (const k of ['echo', 'agc']) next[k] = !!v[k]
    }
    const restart =
      requestOn &&
      next.mode === 'open' &&
      prefs.mode === 'open' &&
      ['input', 'inputGain', 'echo', 'noise', 'agc', 'enhanced', 'gate'].some(
        (k) => next[k] !== prefs[k],
      )
    if (requestOn && (restart || next.mode !== prefs.mode)) switchMic(false)
    if (next.mode !== prefs.mode) hardMute = false
    const profileChanged = next.name !== prefs.name || next.image !== prefs.image
    Object.assign(prefs, next)
    localStorage.preferences = JSON.stringify(prefs)
    backupProfile()
    dialog.close()
    if (profileChanged) publish()
    if (state) {
      tree()
      detail()
      refreshMic()
    } else render()
    media.output().catch(() => notice('Output unavailable. Choose System default in Audio.'))
    if (restart) switchMic(true)
  }
  if (first) f.name.focus()
}
