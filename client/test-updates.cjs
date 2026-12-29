const assert = require('node:assert/strict')
const { candidate } = require('./updates')
const asset = {
  name: 'TS-Connect-Client-0.2.10-Windows-x64.zip',
  state: 'uploaded',
  size: 1024,
  digest: 'sha256:' + '1'.repeat(64),
}
const info = { tag_name: 'v0.2.10', assets: [asset] }
assert.equal(candidate(info, '0.2.4').version, '0.2.10')
assert.equal(candidate(info, '0.2.10'), null)
assert.equal(candidate(info, '0.3.0'), null)
assert.equal(candidate({ ...info, prerelease: true }, '0.2.4'), null)
assert.equal(candidate({ ...info, draft: true }, '0.2.4'), null)
assert.throws(() => candidate({ ...info, assets: [] }, '0.2.4'))
assert.throws(() => candidate({ ...info, assets: [{ ...asset, digest: null }] }, '0.2.4'))
assert.equal(
  candidate(info, '0.2.4').url,
  'https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.10/' + asset.name,
)
console.log('PASS stable release selection, version ordering and mandatory SHA-256')
