const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
process.chdir(__dirname)
const node = path.resolve('node_modules/node-win-x64/bin/node.exe')
const run = (args) =>
  execFileSync(node, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 8000000 })
fs.mkdirSync('out', { recursive: true })
let notices = 'Node.js ' + run(['--version']) + fs.readFileSync('Node-LICENSE.txt', 'utf8')
const packages = Object.keys(require('../package-lock.json').packages).filter(Boolean)
for (const name of packages) {
  const dir = path.join('..', name)
  const license = fs.readdirSync(dir).find((f) => /^licen[sc]e(\.txt|\.md)?$/i.test(f))
  if (license) notices += '\n\n' + name + '\n' + fs.readFileSync(path.join(dir, license), 'utf8')
}
fs.writeFileSync('out/licenses.txt', notices)
require('esbuild').buildSync({
  entryPoints: ['../windows.js'],
  bundle: true,
  platform: 'node',
  target: 'node26',
  outfile: 'out/main.cjs',
  format: 'cjs',
  external: ['bufferutil', 'utf-8-validate'],
  define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
})
fs.writeFileSync(
  'out/sea.json',
  JSON.stringify({
    main: path.resolve('out/main.cjs'),
    output: path.resolve('out/TS-Connect-Server.exe'),
    disableExperimentalSEAWarning: true,
    assets: { licenses: path.resolve('out/licenses.txt') },
  }),
)
run(['--build-sea=out/sea.json'])
