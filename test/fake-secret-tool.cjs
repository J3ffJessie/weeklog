// A keyring in a file. Like the real one, lookup of nothing exits with 1.
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const [action, ...rest] = process.argv.slice(2)
const path = join(process.env.FAKE_ROOT, 'keyring.json')
appendFileSync(join(process.env.FAKE_ROOT, 'secret-tool.log'), JSON.stringify(process.argv.slice(2)) + '\n')
if (process.env.FAKE_LOCKED) { process.stderr.write('locked'); process.exit(1) }
const ring = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
const name = rest.filter((a) => !a.startsWith('--')).join(' ')
if (action === 'store') ring[name] = readFileSync(0, 'utf8')
if (action === 'clear') delete ring[name]
if (action === 'lookup') { if (!(name in ring)) process.exit(1); process.stdout.write(ring[name]) } else writeFileSync(path, JSON.stringify(ring))
