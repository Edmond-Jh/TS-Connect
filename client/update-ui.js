const updateButton = $('updates')
const versionText = updateButton.textContent
let available,
  installing = false
function updateProgress(n) {
  updateButton.textContent = n === 100 ? 'Verifying…' : 'Downloading · ' + n + '%'
}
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
    if (!manual) return
    installing = true
    try {
      const error = await bridge.install(available)
      if (error) notice(error)
    } finally {
      installing = false
      updateButton.textContent = 'Update'
    }
    return
  }
  available = null
  updateButton.textContent = versionText
  updateButton.title = 'Check for updates'
  updateButton.className = ''
  if (manual)
    notice(
      result.error
        ? 'Unable to check GitHub for a verified Windows release.'
        : 'TS Connect is up to date.',
    )
}
updateButton.onclick = () => checkUpdate(true)
setTimeout(() => checkUpdate(false), 5000)
setInterval(() => checkUpdate(false), 6 * 3600000)
