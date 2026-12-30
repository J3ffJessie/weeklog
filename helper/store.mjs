import { mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const home = () => process.env.WEEKLOG_HOME || join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'weeklog')
export const weekDir = (id) => join(home(), 'weeks', id)

const DEFAULTS = {
  roots: ['~/Work'], depth: 3, emails: [], week: { day: 5, hour: 16 },
  models: { rundown: 'sonnet', article: 'opus' }, budget: { rundown: 1, article: 3 }, repos: {},
  weeklyArticle: false, // whether the weekly run writes the article too
  ai: { use: null, services: {} }, // nothing is sent until the user chooses
}

async function readJson(path) {
  let text
  try { text = await readFile(path, 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  try { return JSON.parse(text) } catch { throw new Error(`${path} is not valid JSON`) }
}

export async function loadConfig() {
  const saved = (await readJson(join(home(), 'config.json'))) ?? {}
  const config = { ...DEFAULTS, ...saved }
  for (const key of ['week', 'models', 'budget', 'ai']) config[key] = { ...DEFAULTS[key], ...saved[key] }
  const { day, hour } = config.week
  if (!(Number.isInteger(day) && day >= 0 && day <= 6 && Number.isInteger(hour) && hour >= 0 && hour <= 23)) throw new Error('config.json: week needs a day from 0 (Sunday) to 6 and an hour from 0 to 23')
  config.roots = config.roots.map((r) => resolve(r.replace(/^~(?=\/|$)/, homedir())))
  return config
}

// Only what the user set is saved, so later defaults still reach them.
async function change(edit) {
  const path = join(home(), 'config.json')
  const saved = (await readJson(path)) ?? {}
  edit(saved)
  await write(path, JSON.stringify(saved, null, 2) + '\n')
}

export const setRepo = (name, values) => change((saved) => { saved.repos = { ...saved.repos, [name]: { ...saved.repos?.[name], ...values } } })
export const setWeeklyArticle = (on) => change((saved) => { saved.weeklyArticle = on })
export const useAi = (id) => change((saved) => { saved.ai = { ...saved.ai, use: id } })
export const setAi = (id, values) => change((saved) => { saved.ai = { ...saved.ai, services: { ...saved.ai?.services, [id]: { ...saved.ai?.services?.[id], ...values } } } })

export async function write(path, text) {
  await mkdir(join(path, '..'), { recursive: true, mode: 0o700 })
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, text, { mode: 0o600 })
  await rename(temp, path)
}

export const saveJson = (id, name, value) => write(join(weekDir(id), name), JSON.stringify(value, null, 2) + '\n')
export const loadJson = (id, name) => readJson(join(weekDir(id), name))
export const loadStatus = () => readJson(join(home(), 'status.json'))
export const saveStatus = (status) => write(join(home(), 'status.json'), JSON.stringify({ v: 1, at: new Date().toISOString(), ...status }) + '\n')

// Always a new file: an earlier draft may have been edited.
export async function saveDraft(id, text) {
  await mkdir(weekDir(id), { recursive: true, mode: 0o700 })
  for (let n = 1; ; n++) {
    const path = join(weekDir(id), `article-${n}.md`)
    try {
      const file = await open(path, 'wx', 0o600)
      await file.writeFile(text)
      await file.close()
      return path
    } catch (error) { if (error.code !== 'EEXIST') throw error }
  }
}

export async function drafts(id) {
  const names = await readdir(weekDir(id)).catch(() => [])
  return names.filter((n) => /^article-\d+\.md$/.test(n)).sort((a, b) => parseInt(a.slice(8)) - parseInt(b.slice(8))).map((n) => join(weekDir(id), n))
}

export async function latestWeek() {
  const ids = await readdir(join(home(), 'weeks')).catch(() => [])
  let best = null
  for (const id of ids) {
    const evidence = await loadJson(id, 'evidence.json')
    if (evidence && (!best || evidence.savedAt > best.savedAt)) best = { id, savedAt: evidence.savedAt }
  }
  return best?.id ?? null
}

export async function withLock(work) {
  await mkdir(home(), { recursive: true, mode: 0o700 })
  const path = join(home(), 'lock')
  for (let attempt = 0; ; attempt++) {
    try {
      const file = await open(path, 'wx', 0o600)
      await file.writeFile(String(process.pid))
      await file.close()
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const pid = parseInt(await readFile(path, 'utf8').catch(() => ''))
      if (attempt || !pid || alive(pid)) throw new Error(`Another weeklog run is in progress. If that is wrong, delete ${path}`)
      await rm(path, { force: true })
    }
  }
  const release = () => rm(path, { force: true })
  const stop = () => release().finally(() => process.exit(130))
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try { return await work() } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    await release()
  }
}

export async function running() {
  const pid = parseInt(await readFile(join(home(), 'lock'), 'utf8').catch(() => ''))
  return Boolean(pid) && alive(pid)
}

// A job that was killed cannot say so itself. Whoever looks next does, after
// leaving a new job a moment to take the lock.
export async function settle({ grace = 20_000 } = {}) {
  const status = await loadStatus()
  if (status?.state !== 'working' || await running() || Date.now() - Date.parse(status.at) < grace) return status
  await saveStatus({ state: 'problem', task: status.task, week: status.week, error: 'The last run stopped before it finished' })
  return loadStatus()
}

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}
