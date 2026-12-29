import { fileURLToPath } from 'node:url'
import { run } from './exec.mjs'
import * as store from './store.mjs'

const SYSTEMD_RUN = process.env.WEEKLOG_SYSTEMD_RUN || 'systemd-run'
const PASSED_ON = ['WEEKLOG_HOME', 'WEEKLOG_GH', 'WEEKLOG_CLAUDE', 'FAKE_ROOT']
const quote = (s) => `"${s.replace(/(["\\])/g, '\\$1')}"`

// Starts a weeklog command as a service of its own, so that closing the panel
// or restarting the shell does not end it.
export async function start(task, args, week) {
  if (await store.running()) throw new Error('Another weeklog run is in progress')
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
  await store.saveStatus({ state: 'working', task, week, step: 'Starting' })
  const result = await run(SYSTEMD_RUN, ['--user', '--quiet', '--collect', `--unit=weeklog-${task}-${Date.now()}`,
    // The rundown is private, and would otherwise be kept in the system log.
    '--property=StandardOutput=null',
    // Runs however the job ends, even when it is killed for lack of memory.
    `--property=ExecStopPost=${quote(process.execPath)} ${quote(cli)} settle`,
    ...PASSED_ON.filter((name) => process.env[name]).map((name) => `--setenv=${name}=${process.env[name]}`),
    '--', process.execPath, cli, ...args])
  if (!result.ok) {
    const error = `The job could not be started: ${result.failure ?? result.stderr}`
    await store.saveStatus({ state: 'problem', task, week, error })
    throw new Error(error)
  }
}
