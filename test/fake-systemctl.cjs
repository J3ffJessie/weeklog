const { appendFileSync, existsSync, rmSync, writeFileSync } = require('node:fs')
const root = process.env.FAKE_ROOT
const args = process.argv.slice(3)
appendFileSync(root + '/systemctl.log', args.join(' ') + '\n')
if (args[0] === 'restart') writeFileSync(root + '/active', '')
if (args[0] === 'disable') rmSync(root + '/active', { force: true })
if (args[0] === 'is-active') process.exitCode = existsSync(root + '/active') ? 0 : 3
if (args[0] === 'show') process.stdout.write('@1772834400\n')
