const updateButton = $('updates')
const versionText = updateButton.textContent
let available,
  installing = false
async function checkUpdate(manual) {
  if (installing) return
  if (manual && !available) updateButton.textContent = 'Checking…'
  const result = manual && available ? { version: available } : await bridge.updates()
  if (result.busy) return
  if (result.version) {
    available = result.version
    updateButton.className = 'ready'
    updateButton.textContent = 'Update'
    updateButton.title = 'Install v' + available
    if (!manual || updateButton.dataset.ready !== available) {
      updateButton.dataset.ready = available
      return
    }
    installing = true
    try {
      if (!backupProfile()) return
      updateButton.textContent = 'Installing…'
      const error = await bridge.install(available, {
        deaf,
        ptt: prefs.mode === 'ptt',
        muted: prefs.mode === 'ptt' || deaf ? hardMute : !requestOn,
      })
      if (error) notice(error)
    } finally {
      installing = false
      updateButton.textContent = 'Update'
    }
    return
  }
  delete updateButton.dataset.ready
  available = null
  updateButton.textContent = versionText
  updateButton.title = 'Check for updates'
  updateButton.className = ''
  if (manual)
    notice(
      result.error
        ? 'Could not prepare the update. Check your connection and free space.'
        : 'TS Connect is up to date.',
    )
}
updateButton.onclick = () => checkUpdate(true)
setTimeout(() => checkUpdate(false), 5000)
setInterval(() => checkUpdate(false), 30 * 60000)
