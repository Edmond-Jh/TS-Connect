const $ = (id) => document.getElementById(id),
  send = (v) => bridge.send(v)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const icon = (k) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  icons[k] +
  '</svg>'
const btn = (k, label = '') => icon(k) + esc(label)
const dialog = document.querySelector('dialog'),
  books = Object.assign(Object.create(null), JSON.parse(localStorage.books || '{}'))
let state = null,
  selected = null,
  tab = 'server',
  address = '',
  deaf = false,
  logs = {},
  timer,
  retrying = null,
  connecting = false
const collapsed = new Set(),
  me = () => state?.users.find((u) => u.id === state.me),
  roleOf = (u) => state.roles.find((r) => r.id === u.role),
  room = (id) => state.rooms.find((r) => r.id === id)
function notice(msg) {
  $('toast').hidden = false
  $('toast').textContent = msg
  clearTimeout(timer)
  timer = setTimeout(() => ($('toast').hidden = true), 4200)
  log('server', msg)
}
function log(k, text, name) {
  const lines = (logs[k] ??= [])
  lines.push(
    '<small>' +
      new Date().toLocaleTimeString([], { hour12: false }) +
      '</small>' +
      (name ? '<b>' + esc(name) + '</b>  ' : '') +
      '<bdi>' +
      esc(text) +
      '</bdi>',
  )
  if (lines.length > 200) lines.shift()
  if (tab === k) showLog()
}
function modal(title, body, ok, action) {
  $('heading').textContent = title
  $('fields').innerHTML = body
  $('ok').hidden = !ok
  $('ok').style.display = ok ? '' : 'none'
  $('ok').textContent = ok
  $('form').onsubmit = (e) => {
    e.preventDefault()
    if (!ok) return
    const data = Object.fromEntries(new FormData(e.target))
    dialog.close()
    action(data)
  }
  if (!dialog.open) dialog.showModal()
}
$('cancel').onclick = () => dialog.close()
const input = (title, k, value = '', type = 'text', extra = 'required') =>
  '<label>' +
  title +
  '</label><input name="' +
  k +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" ' +
  extra +
  '>'
const check = (title, k, on = true) =>
  '<label class="check"><input type="checkbox" name="' +
  k +
  '" ' +
  (on ? 'checked' : '') +
  '>' +
  title +
  '</label>'
function login(addr = localStorage.last || '') {
  if (!state) $('detail').classList.remove('streaming')
  const fields =
    input(
      'Server address',
      'address',
      addr,
      'text',
      'required placeholder="IP or hostname[:11000]"',
    ) +
    input('Server password', 'password', '', 'password', 'placeholder="Optional"') +
    '<div style="margin-top:16px">' +
    check('Save to bookmarks', 'save') +
    '</div>'
  function go(v) {
    retrying = null
    address = v.address.trim()
    localStorage.last = address
    v.name = prefs.name
    if (v.save) {
      books[address] ??= address
      localStorage.books = JSON.stringify(books)
    }
    backupProfile()
    media.reset()
    media.resume()
    hardMute = deaf = false
    media.deafen(false)
    refreshEars()
    state = null
    connecting = true
    resetChats()
    collapsed.clear()
    bindKeys()
    media.output().catch(() => notice('Choose another playback device.'))
    render()
    log('server', 'Connecting to ' + address + '…')
    bridge.connect({ address, name: prefs.name, password: v.password })
  }
  if (state) return modal('Connect to server', fields, 'Connect', go)
  $('detail').innerHTML =
    '<form id="home"><div class="hero"><img src="logo.png"><div><h1>Connect to server</h1><p>Enter a TS Connect server address to join.</p></div></div>' +
    fields +
    '<div class="actions"><button class="primary">' +
    btn('plug', connecting ? 'Connecting…' : 'Connect') +
    '</button></div></form>'
  $('home').onsubmit = (e) => {
    e.preventDefault()
    go(Object.fromEntries(new FormData(e.target)))
  }
}
function menu(e, items) {
  e.preventDefault()
  e.stopPropagation()
  const el = $('menu')
  el.replaceChildren()
  el.hidden = false
  for (const [name, fn] of items) {
    const b = document.createElement('button')
    b.textContent = name
    b.onclick = () => {
      el.hidden = true
      fn()
    }
    el.append(b)
  }
  el.style.left = Math.min(e.clientX, innerWidth - 220) + 'px'
  el.style.top = Math.min(e.clientY, innerHeight - el.offsetHeight - 10) + 'px'
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#menu')) $('menu').hidden = true
})
function create(parent) {
  modal(parent ? 'New subchannel' : 'New channel', input('Channel name', 'name'), 'Create', (v) =>
    send({ t: 'create', parent, name: v.name }),
  )
}
function assign(u) {
  modal(
    'Assign role · ' + u.name,
    '<select name="role">' +
      state.roles
        .filter((r) => r.id !== 'owner')
        .map(
          (r) =>
            '<option value="' +
            esc(r.id) +
            '" ' +
            (r.id === u.role ? 'selected' : '') +
            '>' +
            esc(r.name) +
            '</option>',
        )
        .join('') +
      '</select>',
    'Assign',
    (v) => send({ t: 'assign', id: u.id, role: v.role }),
  )
}
function permissions() {
  const owner = me().role === 'owner'
  modal(
    'Server permissions',
    state.roles
      .map(
        (r) =>
          '<p>' +
          esc(r.name) +
          ' · ' +
          [r.manage ? 'channels' : '', r.share ? 'screen share' : ''].filter(Boolean).join(', ') +
          '</p>',
      )
      .join('') +
      (owner
        ? input('New role name', 'name') +
          '<br>' +
          check('Manage channels', 'manage', false) +
          '<br>' +
          check('Share screen', 'share') +
          '<br><p>Right-click a user to assign a role.</p>'
        : input('One-time owner key', 'key', '', 'password')),
    owner ? 'Create role' : 'Use key',
    (v) =>
      send(
        owner
          ? { t: 'role', name: v.name, manage: !!v.manage, share: !!v.share }
          : { t: 'claim', key: v.key.trim() },
      ),
  )
}
function join(id) {
  if (id !== me().room) {
    media.reset()
    send({ t: 'join', id })
  }
}
function tree() {
  const el = $('tree'),
    manage = roleOf(me()).manage
  el.innerHTML =
    '<div class="row root" id="root">' +
    icon('server') +
    '<b>' +
    esc(state.name) +
    '</b><span class="space"></span><small>' +
    state.users.length +
    '</small></div>'
  $('root').onclick = () => {
    selected = null
    detail()
  }
  $('root').oncontextmenu = (e) =>
    menu(e, [
      ...(manage ? [['Create channel', () => create()]] : []),
      ['Permissions', permissions],
      ['Disconnect', bridge.quit],
    ])
  function walk(parent, level) {
    for (const r of state.rooms.filter((r) => (r.parent || null) === parent)) {
      const members = state.users.filter((u) => u.room === r.id),
        has = members.length || state.rooms.some((v) => v.parent === r.id),
        fold = collapsed.has(r.id)
      const row = document.createElement('div')
      row.className = 'row' + (me().room === r.id ? ' current' : '')
      row.style.paddingLeft = level * 19 + 5 + 'px'
      row.innerHTML =
        (has ? icon(fold ? 'chevron-right' : 'chevron-down') : '<span style="width:16px"></span>') +
        icon('volume-2') +
        '<span>' +
        esc(r.name) +
        '</span><span class="space"></span><small>' +
        members.length +
        '</small>'
      row.onclick = (e) => {
        if (has && row.firstChild.contains(e.target)) {
          fold ? collapsed.delete(r.id) : collapsed.add(r.id)
          tree()
        } else {
          selected = r.id
          detail()
        }
      }
      row.ondblclick = () => join(r.id)
      row.oncontextmenu = (e) =>
        menu(e, [
          ['Join channel', () => join(r.id)],
          ...(manage
            ? [
                ['Create subchannel', () => create(r.id)],
                [
                  'Rename',
                  () =>
                    modal('Rename channel', input('Name', 'name', r.name), 'Rename', (v) =>
                      send({ t: 'rename', id: r.id, name: v.name }),
                    ),
                ],
                [
                  'Delete channel',
                  () =>
                    modal('Delete channel?', esc(r.name), 'Delete', () =>
                      send({ t: 'delete', id: r.id }),
                    ),
                ],
              ]
            : []),
        ])
      el.append(row)
      if (fold) continue
      for (const u of members) {
        const b = document.createElement('div')
        b.className = 'row member' + (media.talking(u.id) ? ' talk' : '')
        b.id = 'user' + u.id
        b.style.paddingLeft = level * 19 + 51 + 'px'
        b.innerHTML =
          avatar(u) +
          '<span>' +
          esc(u.name) +
          (u === me() ? ' (you)' : '') +
          '</span>' +
          (u.role === 'owner' ? icon('crown') : '') +
          '<span class="space"></span>' +
          (u.live ? '<b class="badge">LIVE</b>' : '') +
          (volumeOf(u.uid).muted ? '<small class="localMuted">MUTED</small>' : '') +
          (u.muted || u.deafened || (u === me() && deaf)
            ? '<span class="micMuted">' + icon('mic-off') + '</span>'
            : '') +
          ((u === me() ? deaf : u.deafened)
            ? '<span class="deafened" title="Deafened" aria-label="Deafened">' +
              icon('headphones-off') +
              '</span>'
            : '')
        if (u.live && u !== me() && u.room === me().room) {
          const toggle = document.createElement('button')
          toggle.className = 'joinStream'
          toggle.textContent = watching.has(u.id) ? 'Leave' : 'Join Stream'
          toggle.onclick = (e) => {
            e.stopPropagation()
            watchStream(u.id)
          }
          toggle.ondblclick = (e) => e.stopPropagation()
          b.querySelector('.badge').replaceWith(toggle)
        }
        b.onclick = () => {
          selected = u
          detail()
        }
        b.ondblclick = () => (u === me() ? setup() : openDM(u))
        b.oncontextmenu = (e) => userMenu(e, u, b.onclick)
        el.append(b)
      }
      walk(r.id, level + 1)
    }
  }
  walk(null, 0)
}
function detail() {
  const box = $('detail'),
    u =
      typeof selected === 'object' && selected
        ? state.users.find((x) => x.id === selected.id)
        : null,
    r = u ? null : room(selected)
  const title = u?.name || r?.name || state.name
  const rows = u
    ? [
        ['Channel', room(u.room).name],
        ['Server role', roleOf(u).name],
        ['Identity', u.uid],
      ]
    : r
      ? [
          ['Server', state.name],
          ['Users', state.users.filter((x) => x.room === r.id).length],
          ['Channel type', r.parent ? 'Subchannel' : 'Permanent'],
        ]
      : [
          ['Address', address],
          ['Online users', state.users.length],
          ['Channels', state.rooms.length],
          ['Your role', roleOf(me()).name],
        ]
  if (stage(box)) return
  const offers = state.users.filter((x) => x.live && x.room === me().room && x !== me())
  const content =
    '<div class="banner">' +
    (u ? avatar(u) : icon(r ? 'volume-2' : 'server')) +
    '<div><small>' +
    (u ? 'USER' : r ? 'VOICE CHANNEL' : 'SERVER') +
    '</small><h1>' +
    esc(title) +
    '</h1></div><section class="wave">' +
    Array.from(
      { length: 36 },
      (_, j) =>
        '<em style="height:' +
        (7 + Math.abs(Math.cos(j * 0.46) * Math.sin(j * 0.1)) * 62) +
        'px"></em>',
    ).join('') +
    '</section></div>' +
    offers
      .map(
        (x) =>
          '<div class="streamOffer">' +
          avatar(x) +
          '<strong>' +
          esc(x.name) +
          '</strong><b class="badge">LIVE</b><button class="primary" data-watch="' +
          x.id +
          '">Join Stream</button></div>',
      )
      .join('') +
    '<div class="info"><div class="label">INFORMATION</div>' +
    rows.map(([k, v]) => '<p>' + k + '<span>' + esc(v) + '</span></p>').join('') +
    (r && r.id !== me().room
      ? '<button class="primary" id="join">Join channel</button>'
      : u && u !== me() && me().role === 'owner'
        ? '<button class="primary" id="assign">Assign role</button>'
        : '') +
    '</div>'
  if (box.dataset.last === content && box.querySelector('.banner')) return
  box.dataset.last = content
  box.innerHTML = content
  for (const b of box.querySelectorAll('[data-watch]'))
    b.onclick = () => watchStream(Number(b.dataset.watch))
  if ($('join')) $('join').onclick = () => join(r.id)
  if ($('assign')) $('assign').onclick = () => assign(u)
}
function render() {
  for (const k of ['role', 'leave', 'mic', 'ears', 'share', 'add']) $(k).disabled = !state
  $('leave').disabled = !state && !connecting
  $('leave').title = connecting ? 'Cancel connection' : 'Disconnect'
  $('treeTitle').textContent = state ? 'Channels' : 'Bookmarks'
  $('status').className = state ? 'online' : ''
  $('status').innerHTML = btn(
    'signal',
    retrying
      ? 'Reconnecting · ' + address + ' · Attempt ' + retrying.attempt
      : state
        ? 'Connected · ' + address
        : connecting
          ? 'Connecting…'
          : 'Disconnected',
  )
  $('who').innerHTML = state
    ? avatar(me()) + esc(me().name + ' · ' + roleOf(me()).name)
    : esc(prefs.name)
  refreshMic()
  $('share').innerHTML =
    state && me().live ? btn('monitor-x', 'Stop sharing') : btn('monitor-up', 'Share Screen')
  $('share').className = state && me().live ? 'danger' : ''
  if (state) {
    $('add').disabled = !roleOf(me()).manage
    $('share').disabled = !roleOf(me()).share
    tree()
    detail()
  } else {
    bookmarks()
    login()
    if (retrying) {
      $('home').innerHTML =
        '<div class="hero"><img src="logo.png"><div><h1>Reconnecting…</h1><p>' +
        esc(address) +
        ' · Attempt ' +
        retrying.attempt +
        '</p></div></div><p>Returning to ' +
        esc(retrying.room) +
        ' when the connection recovers.</p><div class="actions"><button type="button" id="cancelRetry">Cancel</button></div>'
      $('cancelRetry').onclick = () => bridge.quit()
    }
    $('ping').textContent = '— ms'
  }
  showLog()
}
function verifyCertificate({ host, previous, current }) {
  connecting = false
  render()
  log('server', 'Certificate changed for ' + host + '. Verification required.')
  modal(
    'Verify server change',
    '<p>The certificate for <b>' +
      esc(host) +
      '</b> has changed. Check the address and confirm the change with the server owner.</p>' +
      '<details><summary>Previously trusted SHA-256</summary><code style="overflow-wrap:anywhere">' +
      esc(previous) +
      '</code></details>' +
      '<p class="hint">Ask the owner for the SHA-256 from the server console or data/fingerprint.txt over a trusted channel. Cancel if this was unexpected.</p>' +
      input(
        'Verified SHA-256',
        'fingerprint',
        '',
        'text',
        'required autocomplete="off" spellcheck="false" placeholder="Paste the full fingerprint"',
      ) +
      '<div id="formError" role="alert"></div><details><summary>New SHA-256</summary><code style="overflow-wrap:anywhere">' +
      esc(current) +
      '</code></details><button type="button" class="danger" id="replacePin">Forget this server fingerprint &amp; reconnect…</button>',
    'Verify and reconnect',
    () => {},
  )
  const form = $('form')
  let submitted = false
  dialog.addEventListener(
    'close',
    () => {
      if (!submitted) bridge.cancelChange()
    },
    { once: true },
  )
  $('replacePin').onclick = async () => {
    if (!(await bridge.replacePin())) return
    submitted = true
    dialog.close()
    connecting = true
    render()
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const fingerprint = form.elements.fingerprint.value
    if (!(await bridge.verifyChange(fingerprint))) {
      $('formError').textContent = 'Fingerprint mismatch. Confirm the full SHA-256 with the owner.'
      return
    }
    submitted = true
    dialog.close()
    connecting = true
    render()
  }
}
bridge.on((kind, m) => {
  if (kind === 'data' && m?.t === 'viewers') return media.audience(m.count)
  if (kind === 'congested') return media.congested()
  if (kind === 'data' && m?.t === 'keyframe') return media.keyframe()
  if (kind === 'resuming') {
    address = m.address
    connecting = true
    hardMute = m.muted
    deaf = m.deaf
    media.deafen(deaf)
    refreshEars()
    media.resume()
    media.output().catch(() => notice('Choose another playback device.'))
    retrying = { room: m.room, attempt: 1 }
    render()
    return
  }
  if (kind === 'screen-pcm') return media.screenAudio(m)
  if (kind === 'audio-ended') {
    media.audioEnded()
    return notice('App audio stopped. Restart sharing to choose another app.')
  }
  if (kind === 'open-dm') {
    const key = 'dm:' + m
    if (conversations.has(key)) selectChat(key)
    else {
      const u = state?.users.find((x) => x.uid === m)
      if (u) openDM(u)
    }
    return
  }
  if (kind === 'retry') {
    if (state) {
      if (!deaf && prefs.mode === 'open') hardMute = !requestOn
      retrying = { room: room(me().room).name }
      drafts.set(tab, $('message').value)
      const pending = new Map(drafts)
      media.reset()
      state = null
      requestOn = pttDown = false
      dialog.close()
      $('menu').hidden = true
      resetChats()
      for (const [k, v] of pending) drafts.set(k, v)
      bindKeys()
    }
    retrying = { ...retrying, attempt: m.attempt }
    connecting = true
    render()
    return
  }
  if (kind === 'certificate-change') {
    retrying = null
    resetChats()
    verifyCertificate(m)
    return
  }
  if (kind === 'shortcut') {
    shortcut(m)
    return
  }
  if (kind === 'media') {
    media.receive(m)
    return
  }
  if (kind === 'closed') {
    retrying = null
    media.reset()
    state = null
    connecting = false
    resetChats()
    bindKeys()
    dialog.close()
    render()
    notice(m)
    return
  }
  if (state?.history && m.t === 'threads') {
    for (const peer of m.peers) conversations.set('dm:' + peer.uid, peer.label)
    showLog()
    return
  }
  if (state?.history && m.t === 'history') {
    const el = $('logs'),
      height = el.scrollHeight,
      top = el.scrollTop
    const older = pages.get(m.key)?.oldest > m.items[0]?.seq
    mergeMessages(m.key, m.items, m.more)
    if (older && m.key === tab) el.scrollTop = top + el.scrollHeight - height
    return
  }
  if (m.t === 'avatar' && state) {
    avatarCache.set(m.id, m.image)
    tree()
    detail()
    return
  }
  if ((m.t === 'dm' || m.t === 'poke') && state) {
    receiveSocial(m)
    return
  }
  if (m.t === 'state') {
    const prev = me(),
      prior = state
    const resumed = retrying
    retrying = null
    state = m
    if (prev) {
      const inRoom = m.users.filter((u) => u.room === me().room)
      const wasHere = (u) => prior.users.find((x) => x.id === u.id && x.room === me().room)
      if (prev.room !== me().room || inRoom.some((u) => !wasHere(u))) media.chime('join')
      if (
        prev.room === me().room &&
        prior.users.some((u) => u.room === prev.room && !inRoom.some((x) => x.id === u.id))
      )
        media.chime('leave')
      if (inRoom.some((u) => u.live && !wasHere(u)?.live)) media.chime('share')
    }
    connecting = false
    if (!prev) {
      media.chime('join')
      if (books[address] === address) {
        books[address] = state.name
        localStorage.books = JSON.stringify(books)
        backupProfile()
      }
      bindKeys()
      publish()
      if (state.history) {
        send({ t: 'threads' })
        log('server', 'This server saves channel and private messages.')
      }
      if (deaf) send({ t: 'deafen', value: true })
      if (!state.protocol)
        notice('Update the server to 0.2.1 for profiles, private chat, pokes and deafen status.')
      else if (me().deafened === undefined)
        notice('Update the server to 0.2.1 to share deafen status.')
    }
    if (!prev || prev.room !== me().room) {
      if (prev) pages.delete(prev.room)
      if (prev && !deaf && prefs.mode === 'open') hardMute = !requestOn
      pttDown = false
      switchMic(!deaf && !hardMute && prefs.mode === 'open')
      selected = me().room
      selectChat(me().room, false)
      log('server', 'Joined ' + room(tab).name)
      if (!state.history) log(tab, 'Joined ' + room(tab).name)
    }
    if (resumed) notice('Reconnected · ' + room(me().room).name)
    if (prev?.live && !me().live) media.stopScreen()
    render()
  }
  if (m.t === 'error') {
    if (!me()?.live) media.stopScreen()
    notice(m.msg)
  }
  if (m.t === 'chat' && state) {
    incoming(m.room, m)
    if (m.from !== me().id) media.chime('message')
  }
  if (m.t === 'pong') $('ping').textContent = Date.now() - m.at + ' ms'
})
setInterval(() => {
  if (state) send({ t: 'ping', at: Date.now() })
}, 4000)
$('composer').onsubmit = compose
for (const b of document.querySelectorAll('[data-icon]'))
  b.innerHTML = btn(b.dataset.icon, b.textContent)
$('connect').onclick = () => {
  if (retrying) return bridge.quit()
  login()
  if (!state) $('home').elements.address.focus()
}
$('leave').onclick = () => bridge.quit()
$('favorites').onclick = bookmarks
$('role').onclick = permissions
$('add').onclick = () => create()
$('ears').onclick = () => {
  if (!deaf && prefs.mode === 'open') hardMute = !requestOn
  deaf = !deaf
  pttDown = false
  media.deafen(deaf)
  send({ t: 'deafen', value: deaf })
  switchMic(!deaf && !hardMute && prefs.mode === 'open')
  refreshMic()
  tree()
  refreshEars()
}
function refreshEars() {
  $('ears').innerHTML = icon(deaf ? 'headphones-off' : 'headphones')
  $('ears').setAttribute('aria-pressed', String(deaf))
  $('ears').className = deaf ? 'danger' : ''
  $('ears').title = deaf ? 'Undeafen' : 'Deafen'
}
$('mic').onclick = toggleMic
$('settings').onclick = () => setup()
$('share').onclick = async () => {
  if (me().live) {
    media.stopScreen()
    send({ t: 'live', value: false })
    return
  }
  try {
    const list = await bridge.list()
    modal(
      'Share screen',
      '<label>Screen or window</label><select name="source">' +
        list.map((x) => '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>').join('') +
        '</select><label>Quality</label><select name="quality"><option>480p15</option><option>540p30</option><option selected>720p30</option><option>1080p30</option><option>1080p60</option></select><br>' +
        '<label>Video bitrate</label><select name="rate"><option value="0">Auto · adapts to upload congestion</option><option value="800">0.8 Mbps · Low bandwidth</option><option value="1500">1.5 Mbps</option><option value="3000">3 Mbps</option><option value="5000">5 Mbps</option></select>' +
        '<label>Share audio</label><select name="audio"><option value="">No sound</option>' +
        list
          .filter((x) => x.id.startsWith('window:'))
          .map((x) => '<option value="' + esc(x.id) + '">App · ' + esc(x.name) + '</option>')
          .join('') +
        '<option value="other-apps">System except TS Connect</option></select>' +
        '<p class="hint">Choose a media app to keep other calls private. All tabs in a browser may be heard. System audio includes calls in other apps.</p>',
      'Start sharing',
      async (v) => {
        try {
          await media.startScreen(
            v.source,
            v.audio,
            ...v.quality.split('p').map(Number),
            Number(v.rate),
          )
        } catch (e) {
          media.stopScreen()
          send({ t: 'live', value: false })
          notice(e.message)
        }
      },
    )
  } catch (e) {
    notice(e.message)
  }
}
render()
log('server', 'TS Connect is ready.')

if (!localStorage.preferences) setup(true)
else backupProfile()
bridge.ready(prefs.name)
