import { run } from './exec.mjs'

// API keys live in the system keyring. Each is tied to the address it was given
// for, so changing the address cannot send an old key to a new place.
const TOOL = process.env.WEEKLOG_SECRET_TOOL || 'secret-tool'
const place = (service) => ['service', 'weeklog', 'account', service.id, 'address', service.url]
const failed = (result, what) => new Error(result.failure?.endsWith('not found') ? 'secret-tool is not installed. It comes with libsecret and keeps API keys in the system keyring' : what)

export async function readKey(service) {
  const result = await run(TOOL, ['lookup', ...place(service)], { timeout: 60_000 })
  if (result.ok) return result.stdout.trim() || null
  if (result.failure || result.stderr) throw failed(result, 'The system keyring could not be read. Is it unlocked?')
  return null
}

export async function saveKey(service, text) {
  const key = text.trim()
  if (!/^[\x21-\x7e]{8,1000}$/.test(key)) throw new Error('That does not look like an API key')
  const result = await run(TOOL, ['store', `--label=Weeklog: ${service.name}`, ...place(service)], { input: key, timeout: 60_000 })
  if (!result.ok) throw failed(result, 'The key could not be saved in the system keyring. Is it unlocked?')
}

export async function removeKey(service) {
  const result = await run(TOOL, ['clear', ...place(service)], { timeout: 60_000 })
  if (result.failure || (!result.ok && result.stderr)) throw failed(result, 'The key could not be removed from the system keyring')
}
