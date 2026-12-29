import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './exec.mjs'

const SYSTEMCTL = process.env.WEEKLOG_SYSTEMCTL || 'systemctl'
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MARK = '# Written by weeklog. "weeklog schedule off" removes it.'
const unit = (name) => join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd/user', name)
const TIMER = 'weeklog.timer'
const SERVICE = 'weeklog.service'
export const launcher = () => fileURLToPath(new URL('../bin/weeklog', import.meta.url))

async function systemctl(args) {
  const result = await run(SYSTEMCTL, ['--user', ...args])
  if (!result.ok) throw new Error(`systemctl ${args[0]} failed: ${result.failure ?? result.stderr}`)
  return result.stdout
}

const read = (name) => readFile(unit(name), 'utf8').catch(() => null)
const exists = (path) => access(path).then(() => true, () => false)
const escape = (s) => s.replace(/%/g, '%%')

function units(path, { day, hour }) {
  if (/[\n\r]/.test(path)) throw new Error('weeklog is in a folder whose name systemd cannot use')
  // An argument of env, because systemd refuses some characters in a program path.
  // In a command line it also expands $ and reads quotes and backslashes.
  const quoted = `"${escape(path).replace(/(["\\])/g, '\\$1').replace(/\$/g, '$$$$')}"`
  const home = process.env.WEEKLOG_HOME ? `Environment="WEEKLOG_HOME=${escape(process.env.WEEKLOG_HOME).replace(/(["\\])/g, '\\$1')}"\n` : ''
  return {
    [TIMER]: `${MARK}
[Unit]
Description=Weekly rundown of what you built

[Timer]
OnCalendar=${DAYS[day]} *-*-* ${String(hour).padStart(2, '0')}:00:00
# A run missed while the computer was off happens after the next start.
Persistent=true

[Install]
WantedBy=timers.target
`,
    [SERVICE]: `${MARK}
[Unit]
Description=Weekly rundown of what you built
# Nothing runs once the plugin is gone.
ConditionPathExists=${escape(path)}

[Service]
Type=oneshot
ExecStart=/usr/bin/env ${quoted} run --last --scheduled
ExecStopPost=/usr/bin/env ${quoted} settle
${home}# The rundown is private, and would otherwise be kept in the system log.
StandardOutput=null
Nice=10
`,
  }
}

const pathIn = (service) => /^ConditionPathExists=(.*)$/m.exec(service ?? '')?.[1].replace(/%%/g, '%') ?? null

export async function status(week) {
  const service = await read(SERVICE)
  const timer = await read(TIMER)
  const path = service?.startsWith(MARK) ? pathIn(service) : null
  const on = Boolean(path) && timer !== null && await exists(path) && (await run(SYSTEMCTL, ['--user', 'is-active', TIMER])).ok
  let next = null
  if (on) {
    const value = (await run(SYSTEMCTL, ['--user', 'show', TIMER, '--property=NextElapseUSecRealtime', '--value', '--timestamp=unix'])).stdout.trim()
    if (/^@\d+$/.test(value)) next = new Date(value.slice(1) * 1000).toISOString()
  }
  return { on, next, day: week.day, hour: week.hour, path }
}

export async function on(week) {
  for (const name of [TIMER, SERVICE]) {
    const text = await read(name)
    if (text !== null && !text.startsWith(MARK)) throw new Error(`${unit(name)} belongs to something else`)
  }
  await mkdir(unit('.'), { recursive: true })
  for (const [name, text] of Object.entries(units(launcher(), week))) await writeFile(unit(name), text)
  await systemctl(['daemon-reload'])
  await systemctl(['enable', TIMER])
  await systemctl(['restart', TIMER]) // also picks up a new time when it was on already
}

export async function off() {
  const ours = []
  for (const name of [TIMER, SERVICE]) if ((await read(name))?.startsWith(MARK)) ours.push(name)
  if (!ours.length) return
  if (ours.includes(TIMER)) {
    await run(SYSTEMCTL, ['--user', 'disable', '--now', TIMER])
    // Otherwise switching it on again weeks later would count as a missed run.
    await run(SYSTEMCTL, ['--user', 'clean', '--what=state', TIMER])
  }
  for (const name of ours) await rm(unit(name), { force: true })
  await systemctl(['daemon-reload'])
}
