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
    backupProfile()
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
  watching.clear()
  focused = null
  conversations.clear()
  pages.clear()
  pokeQueue.length = 0
  drafts.clear()
  photos.clear()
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
const photos = new Map()
function renderAttachment() {
  const photo = photos.get(tab)
  $('photoDraft').hidden = !photo
  const img = $('photoDraft').querySelector('img')
  if (photo) img.src = photo
  else img.removeAttribute('src')
}
document.getElementById('photoDraft').onclick = () => {
  photos.delete(tab)
  renderAttachment()
}
async function preparePhoto(file, peer) {
  if (!peer || !file) return
  try {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12 * 1024 * 1024)
      throw Error('Choose a JPG, PNG or WebP under 12 MB.')
    const bitmap = await createImageBitmap(file)
    let photo
    try {
      const canvas = document.createElement('canvas')
      for (const edge of [1600, 1200, 900, 640, 420]) {
        const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        photo = canvas.toDataURL('image/jpeg', 0.8)
        if (photo.length <= 300000) break
      }
    } finally {
      bitmap.close()
    }
    if (
      tab !== 'dm:' + peer.uid ||
      !state?.photos ||
      !state.users.some((u) => u.uid === peer.uid && u.id === peer.id)
    )
      return notice('Conversation changed. Select the photo again.')
    photos.set(tab, photo)
    renderAttachment()
    $('message').focus()
  } catch (e) {
    notice(e.message)
  }
}
document.getElementById('attach').onclick = () => {
  const peer = state?.users.find((u) => u.uid === tab.slice(3))
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp'
  input.onchange = () => preparePhoto(input.files[0], peer)
  input.click()
}
document.getElementById('logs').addEventListener('click', (e) => {
  if (!e.target.matches('.dmPhoto')) return
  const preview = document.createElement('dialog')
  preview.className = 'photoPreview'
  const img = e.target.cloneNode()
  img.loading = 'eager'
  preview.innerHTML =
    '<div class="photoTools"><button title="Zoom out">−</button><button title="Reset zoom">100%</button><button title="Zoom in">+</button><button>Save as…</button><button title="Close">×</button></div><div class="photoScroll"></div>'
  const frame = preview.lastChild
  frame.append(img)
  const [less, reset, more, save, close] = preview.querySelectorAll('button')
  let scale = 1
  function zoom(n) {
    const w = frame.scrollLeft + frame.clientWidth / 2,
      h = frame.scrollTop + frame.clientHeight / 2
    const old = scale
    scale = Math.min(8, Math.max(0.25, n))
    img.style.width =
      Math.min(
        frame.clientWidth,
        img.naturalWidth,
        (frame.clientHeight * img.naturalWidth) / img.naturalHeight,
      ) *
        scale +
      'px'
    reset.textContent = Math.round(100 * scale) + '%'
    frame.scrollTo(
      (w * scale) / old - frame.clientWidth / 2,
      (h * scale) / old - frame.clientHeight / 2,
    )
  }
  img.onload = () => zoom(1)
  frame.onwheel = (e) => {
    e.preventDefault()
    zoom(scale * (e.deltaY < 0 ? 1.25 : 0.8))
  }
  less.onclick = () => zoom(scale / 1.25)
  more.onclick = () => zoom(scale * 1.25)
  reset.onclick = () => zoom(1)
  img.ondblclick = () => zoom(scale === 1 ? 2 : 1)
  close.onclick = () => preview.close()
  save.onclick = () => bridge.savePhoto(img.src)
  img.oncontextmenu = (e) => {
    e.preventDefault()
    bridge.savePhoto(img.src)
  }
  preview.onclose = () => preview.remove()
  document.body.append(preview)
  preview.showModal()
})
document.getElementById('logs').addEventListener('contextmenu', (e) => {
  if (!e.target.matches('.dmPhoto')) return
  e.preventDefault()
  bridge.savePhoto(e.target.src)
})
function showLog() {
  renderAttachment()
  const direct = tab.startsWith('dm:'),
    partner = direct && state?.users.find((u) => u.uid === tab.slice(3))
  $('attach').hidden = !(partner && state.photos)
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
            (direct &&
            typeof m.photo === 'string' &&
            /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(m.photo)
              ? (m.text && m.text !== 'Photo' ? esc(m.text) + '<br>' : '') +
                '<img class="dmPhoto" alt="Photo" loading="lazy" src="' +
                m.photo +
                '">'
              : esc(m.text)) +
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
        photos.delete(k)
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
  const photo = photos.get(tab)
  if (!state || (!text && !photo) || tab === 'server') return
  if (tab.startsWith('dm:')) {
    const peer = state.users.find((u) => u.uid === tab.slice(3))
    if (!peer) return notice('User offline')
    send({ t: 'dm', uid: peer.uid, id: peer.id, text, photo })
    photos.delete(tab)
    renderAttachment()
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

const watching = new Set()
let focused = null
function watchStream(id) {
  const leave = watching.has(id)
  if (!state.multi) {
    for (const old of watching) media.leaveStream(old)
    watching.clear()
  }
  if (leave) {
    media.leaveStream(id)
    watching.delete(id)
  } else watching.add(id)
  focused = null
  send({ t: 'watch', id: leave && !state.multi ? null : id, multi: !!state.multi, leave })
  tree()
  detail()
}
function stage(box) {
  const members = state.users.filter((u) => u.room === me().room)
  for (const id of watching)
    if (!members.some((u) => u.id === id && u.live)) {
      media.leaveStream(id)
      watching.delete(id)
    }
  const streams = members.filter((u) => u.live && (u === me() || watching.has(u.id)))
  if (streams.length < 2 || !streams.some((u) => u.id === focused)) focused = null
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
    'repeat(' + (focused == null ? Math.ceil(Math.sqrt(streams.length)) : 1) + ',minmax(0,1fr))'
  for (const u of streams) {
    if ($('screen' + u.id)) continue
    const cell = document.createElement('div'),
      view = document.createElement(u === me() ? 'video' : 'canvas')
    view.id = 'screen' + u.id
    cell.dataset.user = u.id
    view.onclick = () => {
      if (!document.fullscreenElement) {
        focused = u.id
        detail()
      }
    }
    const back = document.createElement('button')
    back.className = 'backGrid'
    back.textContent = '← All streams'
    back.onclick = () => {
      focused = null
      detail()
    }
    cell.append(back)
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
      leave.onclick = () => watchStream(u.id)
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
    view.parentElement.hidden = focused != null && focused !== u.id
    view.parentElement.querySelector('.backGrid').hidden = focused == null
    count.querySelector('b').textContent = u.name + ' · ' + (u.viewers ?? '–') + ' watching'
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
    backupProfile()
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
