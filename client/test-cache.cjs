const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { Readable } = require('node:stream')
const { prepare } = require('./updates')
const { select } = require('../server/windows-update')
async function test() {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ts-cache-'))
  const bytes = Buffer.from('test-package')
  const digest = 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex')
  const asset = {
    name: 'TS-Connect-Server-1.0.0.exe',
    size: bytes.length,
    state: 'uploaded',
    digest,
  }
  const release = { tag_name: 'v1.0.0', assets: [asset] }
  assert.equal(select(release, '1.0.0'), undefined)
  assert.equal(select({ ...release, prerelease: true }, '0.2.6'), undefined)
  const update = select(release, '0.2.6')
  let calls = 0
  global.fetch = async (url) => {
    calls++
    return { ok: true, url, body: Readable.from([bytes]) }
  }
  try {
    const client = { ...update, digest }
    const file = await prepare(client, dir)
    assert.equal(await prepare(client, dir), file)
    assert.equal(calls, 1)
    fs.writeFileSync(file, Buffer.alloc(bytes.length))
    await prepare(client, dir)
    assert.equal(calls, 2)
    assert.deepEqual(fs.readFileSync(file), bytes)
    await assert.rejects(prepare({ ...client, digest: 'sha256:' + '1'.repeat(64) }, dir))
    console.log('PASS verified prefetch, reuse and corrupt cache recovery')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
