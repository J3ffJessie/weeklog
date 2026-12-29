// Runs the job, then what systemd would run when it stops.
const { spawnSync } = require('node:child_process')
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
const command = args.slice(args.indexOf('--') + 1)
appendFileSync(process.env.FAKE_ROOT + '/jobs', JSON.stringify(args) + '\n')
if (!process.env.FAKE_KILL) spawnSync(command[0], command.slice(1), { stdio: 'ignore' })
const [node, cli] = [...args.find((a) => a.includes('ExecStopPost')).matchAll(/"([^"]+)"/g)].map((m) => m[1])
if (process.env.FAKE_KILL !== '2') spawnSync(node, [cli, 'settle'], { stdio: 'ignore' })
