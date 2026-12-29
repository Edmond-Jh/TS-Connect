const conversations = new Map(),
  unread = new Map(),
  drafts = new Map()
const mixPrefs = JSON.parse(localStorage.mix || '{}')
const volumeOf = (uid) => mixPrefs[uid] || { volume: 100, muted: false }
function setVolume(uid, v, save = true) {
  mixPrefs[uid] = v
  media.mix(uid)
  if (save) {
    localStorage.mix = JSON.stringify(mixPrefs)
    if (state) tree()
  }
}
function adjust(u) {
  const original = volumeOf(u.uid),
    value = { ...original }
  let saved = false
  modal(
    'Voice volume · ' + u.name,
    range('Voice', 'volume', value.volume) +
      '<br>' +
      check('Mute voice', 'silent', value.muted) +
      '<p class="hint">Right-click a shared screen to adjust its audio separately.</p>',
    'Save',
    () => {
      saved = true
      setVolume(u.uid, value)
    },
  )
  wireRange('volume', (n) => {
    value.volume = n
    setVolume(u.uid, value, false)
  })
  $('form').elements.silent.onchange = (e) => {
    value.muted = e.target.checked
    setVolume(u.uid, value, false)
  }
  dialog.addEventListener(
    'close',
    () => {
      if (!saved) setVolume(u.uid, original)
    },
    { once: true },
  )
}
function userMenu(e, u, info) {
  const v = volumeOf(u.uid)
  const options =
    u === me()
      ? [['Edit profile', () => setup()]]
      : [
          ['Private message', () => openDM(u)],
          [
            'Poke',
            () =>
              state?.protocol !== 2
                ? notice('Update the server for pokes.')
                : modal(
                    'Poke · ' + u.name,
                    input('Message (optional)', 'text', '', 'text', 'maxlength="180"'),
                    'Poke',
                    (v) => {
                      if (!state?.users.some((x) => x.uid === u.uid && x.id === u.id))
                        return notice('User offline')
                      send({ t: 'poke', id: u.id, uid: u.uid, text: v.text })
                    },
                  ),
          ],
          ['Adjust volume…', () => adjust(u)],
          [
            v.muted ? 'Unmute locally' : 'Mute locally',
            () => setVolume(u.uid, { ...v, muted: !v.muted }),
          ],
        ]
  if (me().role === 'owner' && u !== me()) options.push(['Assign role', () => assign(u)])
  menu(e, [['User information', info], ...options])
}
const pokeQueue = []
function showPoke() {
  if (!state || dialog.open || !pokeQueue.length) return
  const m = pokeQueue.shift()
  releaseTalk()
  modal(
    m.name + ' poked you',
    '<p dir="auto" style="overflow-wrap:anywhere">' + esc(m.text || 'Hey! Wake up!') + '</p>',
    'Reply',
    () => {
      const u = state?.users.find((x) => x.uid === m.from)
      if (u) openDM(u)
      else notice('User offline')
    },
  )
}
document.querySelector('dialog').addEventListener('close', () => setTimeout(showPoke, 0))
const pages = new Map()
function loadPage(key, older = false) {
  if (!state?.history || key === 'server') return
  const page = pages.get(key)
  if (older && (!page?.more || page.loading)) return
  if (!older && page?.loaded) return
  if (page) page.loading = true
  send({ t: 'history', key, before: older ? page.oldest : undefined })
}
function mergeMessages(key, items, more) {
  let page = pages.get(key)
  if (!page) {
    page = { rows: new Map(), more: false, oldest: Infinity }
    pages.set(key, page)
  }
  for (const item of items) page.rows.set(item.seq, item)
  if (more !== undefined) {
    page.loaded = true
    page.loading = false
    if (!items.length || items[0].seq <= page.oldest) page.more = more
    page.oldest = Math.min(page.oldest, items[0]?.seq ?? Infinity)
  }
  if (tab === key) showLog()
}
function incoming(key, m) {
  if (state.history && m.seq) mergeMessages(key, [m])
  else log(key, m.text, m.name)
}
function receiveSocial(m) {
  const mine = m.from === me().uid,
    peer = mine ? m.to : m.from,
    label = mine ? m.recipient : m.name
  if (m.t === 'poke') {
    const text =
      (mine ? 'You poked ' + label : label + ' poked you') + (m.text ? ' · ' + m.text : '')
    notice(text)
    if (!mine) {
      media.chime('poke')
      pokeQueue.push(m)
      showPoke()
      controls.attention()
    }
    return
  }
  const k = 'dm:' + peer
  conversations.set(k, label)
  if (tab !== k && !mine) {
    unread.set(k, (unread.get(k) || 0) + 1)
    controls.attention()
  }
  incoming(k, m)
  if (!mine) {
    media.chime('message')
    if (prefs.notifications) controls.notify({ name: m.name, text: m.text, from: m.from })
  }
  if (tab !== k) showLog()
}
function resetChats() {
  watching = null
  conversations.clear()
  pages.clear()
  pokeQueue.length = 0
  drafts.clear()
  unread.clear()
  avatarCache.clear()
  $('message').value = ''
  logs = {}
  tab = 'server'
}
function selectChat(k, focus = true) {
  if (k !== tab) {
    drafts.set(tab, $('message').value)
    $('message').value = drafts.get(k) || ''
  }
  tab = k
  loadPage(k)
  unread.delete(k)
  showLog()
  $('tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  if (focus) $('message').focus()
}
function openDM(u) {
  if (state.protocol !== 2) return notice('Update the server to 0.2.0 for private messages.')
  const k = 'dm:' + u.uid
  conversations.set(k, u.name)
  selectChat(k)
}
function showLog() {
  const direct = tab.startsWith('dm:'),
    partner = direct && state?.users.find((u) => u.uid === tab.slice(3))
  const page = pages.get(tab)
  const lines = page
    ? [...page.rows.values()]
        .sort((a, b) => a.seq - b.seq)
        .map(
          (m) =>
            '<small title="' +
            esc(new Date(m.at).toLocaleString()) +
            '">' +
            esc(
              new Date(m.at).toLocaleString([], {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }),
            ) +
            '</small><b>' +
            esc(m.name) +
            '</b>  <bdi>' +
            esc(m.text) +
            '</bdi>',
        )
    : logs[tab] || []
  $('logs').innerHTML =
    (page?.more ? '<button id="older">Load older messages</button><br>' : '') + lines.join('<br>')
  if ($('older')) $('older').onclick = () => loadPage(tab, true)
  $('logs').scrollTop = $('logs').scrollHeight
  $('message').disabled = !state || tab === 'server' || (direct && !partner)
  $('message').placeholder = !state
    ? 'Connect to a server to chat'
    : tab === 'server'
      ? 'Server activity'
      : direct
        ? partner
          ? 'Private message · ' + partner.name
          : 'User offline'
        : 'Message ' + room(tab)?.name
  const tabs = $('tabs'),
    left = tabs.scrollLeft
  tabs.replaceChildren()
  function add(k, title, ico, priv = false) {
    const button = document.createElement('button')
    button.classList.toggle('active', k === tab)
    button.innerHTML =
      icon(ico) +
      '<span>' +
      esc(title) +
      '</span>' +
      (unread.get(k) ? '<b class="badge">' + unread.get(k) + '</b>' : '')
    button.title = title
    button.onclick = () => selectChat(k)
    tabs.append(button)
    if (priv) {
      const close = document.createElement('button')
      close.className = 'closeDM'
      close.textContent = '×'
      close.title = 'Close conversation'
      close.onclick = () => {
        conversations.delete(k)
        unread.delete(k)
        if (tab === k) selectChat(me().room)
        else showLog()
        drafts.delete(k)
      }
      tabs.append(close)
    }
  }
  add('server', 'Server', 'server')
  if (state) {
    add(me().room, room(me().room).name, 'messages-square')
    for (const [k, label] of conversations) {
      const u = state.users.find((u) => u.uid === k.slice(3))
      add(k, u?.name || label + ' (offline)', 'circle-user-round', true)
    }
  }
  tabs.scrollLeft = left
}
function compose(e) {
  e.preventDefault()
  const text = $('message').value.trim()
  if (!state || !text || tab === 'server') return
  if (tab.startsWith('dm:')) {
    const peer = state.users.find((u) => u.uid === tab.slice(3))
    if (!peer) return notice('User offline')
    send({ t: 'dm', uid: peer.uid, id: peer.id, text })
  } else if (tab === me().room) send({ t: 'chat', text })
  else return
  drafts.delete(tab)
  $('message').value = ''
}
function refreshFullscreenButtons() {
  for (const button of document.querySelectorAll('#stage .fullscreenToggle')) {
    const expanded = document.fullscreenElement === button.parentElement
    button.title = expanded ? 'Exit fullscreen (Esc)' : 'Fullscreen'
    button.setAttribute('aria-label', button.title)
    button.innerHTML = icon(expanded ? 'shrink' : 'expand')
  }
}
document.addEventListener('fullscreenchange', refreshFullscreenButtons)

let watching = null
function watchStream(id) {
  if (watching !== null) media.leaveStream(watching)
  watching = id
  send({ t: 'watch', id })
  tree()
  detail()
}
function stage(box) {
  const members = state.users.filter((u) => u.room === me().room)
  if (watching !== null && !members.some((u) => u.id === watching && u.live)) {
    media.leaveStream(watching)
    watching = null
  }
  const streams = members.filter((u) => u.live && (u === me() || u.id === watching))
  box.classList.toggle('streaming', !!streams.length)
  if (!streams.length) return false
  if (!$('stage')) {
    box.innerHTML = '<section id="stage"></section>'
    delete box.dataset.last
  }
  const grid = $('stage')
  for (const cell of [...grid.children])
    if (!streams.some((u) => String(u.id) === cell.dataset.user)) cell.remove()
  grid.style.gridTemplateColumns =
    'repeat(' + Math.ceil(Math.sqrt(streams.length)) + ',minmax(0,1fr))'
  for (const u of streams) {
    if ($('screen' + u.id)) continue
    const cell = document.createElement('div'),
      view = document.createElement(u === me() ? 'video' : 'canvas')
    view.id = 'screen' + u.id
    cell.dataset.user = u.id
    if (u === me()) {
      view.muted = true
      view.autoplay = true
      view.playsInline = true
      view.srcObject = media.preview()
    }
    const count = document.createElement('span')
    count.className = 'voiceCount'
    count.innerHTML = icon('people') + '<b></b>'
    const fullscreen = document.createElement('button')
    fullscreen.className = 'fullscreenToggle'
    fullscreen.ondblclick = (event) => event.stopPropagation()
    fullscreen.onclick = view.ondblclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen()
        else await cell.requestFullscreen()
      } catch (error) {
        notice(error.message)
      }
    }
    const fit = document.createElement('button')
    fit.className = 'fitToggle'
    fit.textContent = 'Fill frame'
    fit.onclick = () => {
      fit.textContent = cell.classList.toggle('crop') ? 'Fit entire screen' : 'Fill frame'
    }
    if (u !== me()) {
      const leave = document.createElement('button')
      leave.className = 'leaveStream'
      leave.textContent = 'Leave stream'
      leave.onclick = () => watchStream(null)
      cell.append(leave)
      cell.oncontextmenu = (e) => {
        e.preventDefault()
        e.stopPropagation()
        document.querySelectorAll('.streamMixer').forEach((el) => el.remove())
        const key = 'stream:' + u.uid
        const v = { ...volumeOf(key) }
        const panel = document.createElement('section')
        panel.className = 'streamMixer'
        panel.tabIndex = -1
        panel.innerHTML =
          '<strong>Stream audio · ' +
          esc(u.name) +
          '</strong>' +
          range('Volume', 'streamGain', v.volume) +
          check('Mute stream', 'streamMuted', v.muted) +
          '<p class="stats hint">Measuring stream…</p>'
        cell.append(panel)
        const rect = cell.getBoundingClientRect()
        panel.style.left =
          Math.max(0, Math.min(e.clientX - rect.left, rect.width - panel.offsetWidth)) + 'px'
        panel.style.top =
          Math.max(0, Math.min(e.clientY - rect.top, rect.height - panel.offsetHeight)) + 'px'
        panel.querySelector('[name=streamGain]').oninput = (event) => {
          v.volume = Number(event.target.value)
          panel.querySelector('output').textContent = v.volume + '%'
          setVolume(key, v)
        }
        panel.querySelector('[name=streamMuted]').onchange = (event) => {
          v.muted = event.target.checked
          setVolume(key, v)
        }
        panel.onkeydown = (e) => {
          if (e.key === 'Escape') panel.remove()
        }
        panel.ondblclick = (e) => e.stopPropagation()
        panel.focus()
      }
    }
    cell.append(view, count, fit, fullscreen)
    grid.append(cell)
  }
  for (const u of streams) {
    const view = $('screen' + u.id)
    view.title =
      u.name +
      ' · Double-click for fullscreen' +
      (u === me() ? '' : ' · Right-click for stream volume')
    const count = view.parentElement.querySelector('.voiceCount')
    count.querySelector('b').textContent = members.length
    count.title = members.length + ' in voice · ' + room(me().room).name
    count.setAttribute('aria-label', count.title)
  }
  refreshFullscreenButtons()
  return true
}
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.streamMixer'))
    document.querySelectorAll('.streamMixer').forEach((el) => el.remove())
})
function bookmarks() {
  const entries = Object.keys(books)
  if (state) modal('Bookmarks', '<div id="saved"></div>', null)
  const box = $(state ? 'saved' : 'tree')
  box.innerHTML = entries.length
    ? ''
    : '<p style="padding:10px">Saved servers will appear here.</p>'
  function save() {
    localStorage.books = JSON.stringify(books)
    bookmarks()
  }
  for (const a of entries) {
    const row = document.createElement('div'),
      b = document.createElement('button'),
      edit = document.createElement('button')
    row.className = 'book'
    b.innerHTML =
      icon('bookmark') +
      '<span>' +
      esc(books[a]) +
      (books[a] !== a ? '<small>' + esc(a) + '</small>' : '') +
      '</span>'
    b.onclick = () => {
      dialog.close()
      login(a)
    }
    edit.textContent = 'Edit'
    edit.onclick = () => {
      modal(
        'Edit bookmark',
        input('Server name', 'label', books[a]) +
          input('IP address or hostname (optional port)', 'address', a) +
          '<p class="hint">Passwords are not stored.</p><button id="removeBook" type="button" class="danger">Remove bookmark</button>',
        'Save',
        (v) => {
          const key = v.address.trim()
          if (!key || !v.label.trim() || (key !== a && Object.hasOwn(books, key)))
            return notice('Invalid or duplicate bookmark')
          delete books[a]
          books[key] = v.label.trim()
          if (localStorage.last === a) localStorage.last = key
          save()
          if (!state) login(key)
        },
      )
      $('removeBook').onclick = () => {
        dialog.close()
        delete books[a]
        save()
      }
    }
    b.oncontextmenu = (e) => {
      e.preventDefault()
      edit.click()
    }
    row.append(b, edit)
    box.append(row)
  }
}
