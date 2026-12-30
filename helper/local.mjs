import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { each, run } from './exec.mjs'
import { inWeek } from './week.mjs'
import { mayShowDiff, redact } from './redact.mjs'

// Settings inside a repository must not run programs or change what is printed.
const SAFE = ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', '-c', 'i18n.logOutputEncoding=UTF-8',
  '-c', 'color.ui=false', '-c', 'core.quotePath=false']
const PATCH = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color']

export async function git(path, args, options = {}) {
  // Replacements and grafts let a clone show other contents or parents for a
  // commit than the ones its ID stands for, and so than what was published.
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C.UTF-8' }
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name]
  const result = await run('git', [...SAFE, '-C', path, ...args], { env, timeout: 60_000, ...options })
  if (!result.ok && !options.allowFailure) throw new Error(`git ${args[0]} failed in ${path}: ${result.failure ?? result.stderr}`)
  return result.ok ? result.stdout : ''
}

export async function findRepos(roots, depth) {
  const found = new Map() // by shared .git folder, so a worktree is not a second repo
  async function walk(dir, left) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    if (entries.some((e) => e.name === '.git')) {
      const common = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { allowFailure: true })).trim()
      // Keep the main checkout rather than a worktree when both are found.
      if (common && (!found.has(common) || common === join(dir, '.git'))) found.set(common, dir)
      return
    }
    if (left <= 0) return
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules') await walk(join(dir, e.name), left - 1)
    }
  }
  for (const root of roots) await walk(root, depth)
  return [...found.values()].sort()
}

// owner/name for a GitHub address, or null for anything else.
export function githubName(url) {
  const match = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:|git:\/\/github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim())
  return match ? `${match[1]}/${match[2]}` : null
}

export async function describeRepo(path) {
  const names = (await git(path, ['remote'], { allowFailure: true })).split('\n').filter(Boolean)
  const remotes = []
  for (const name of names) {
    const url = await git(path, ['remote', 'get-url', name], { allowFailure: true })
    remotes.push({ name, github: githubName(url) })
  }
  const email = (await git(path, ['config', 'user.email'], { allowFailure: true })).trim().toLowerCase()
  return { path, remotes, email }
}

export async function readCommits(path, week, emails) {
  const hasHead = await git(path, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFailure: true })
  // An author date is never later than its commit date, short of a wrong clock,
  // so filtering on the commit date first loses nothing. A message cannot hold a NUL.
  const text = await git(path, ['log', '-z', '--branches', '--remotes', ...(hasHead ? ['HEAD'] : []), '--no-merges',
    `--since-as-filter=${week.start.toISOString()}`, '--format=%H%x1f%aI%x1f%cI%x1f%ae%x1f%B'])
  const commits = []
  for (const record of text.split('\0')) {
    const [sha, date, committed, email, ...rest] = record.replace(/^\n/, '').split('\x1f')
    if (!/^[0-9a-f]{40,64}$/.test(sha) || !emails.has(email.toLowerCase()) || !inWeek(date, week)) continue
    const message = rest.join('\x1f').trim()
    const [subject, ...body] = message.split('\n')
    commits.push({ sha, date: new Date(date).toISOString(), committed: new Date(committed).toISOString(), subject, body: body.join('\n').trim() })
  }
  await each(commits, 6, async (commit) => {
    commit.files = parseNumstat(await git(path, ['show', '-z', '--numstat', '--format=', ...PATCH, commit.sha, '--']))
    const patch = await git(path, ['show', '--format=', ...PATCH, commit.sha, '--'], { allowFailure: true })
    commit.patchId = patch ? (await git(path, ['patch-id', '--stable'], { input: patch, allowFailure: true })).split(' ')[0] : ''
  })
  return commits
}

function parseNumstat(text) {
  return text.split('\0').flatMap((line) => {
    const match = /^\n?(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(line)
    return match ? [{ path: match[3], add: +match[1] || 0, del: +match[2] || 0 }] : []
  })
}

// Commits that the given remotes had when this clone last heard from them. Only
// a hint: the address of the remote may have changed since.
export async function pushedCommits(path, remoteNames, week) {
  const refs = []
  for (const name of remoteNames) {
    const text = await git(path, ['for-each-ref', '--format=%(refname)', `refs/remotes/${name}/`], { allowFailure: true })
    refs.push(...text.split('\n').filter(Boolean))
  }
  if (!refs.length) return new Set()
  const text = await git(path, ['rev-list', `--since-as-filter=${week.start.toISOString()}`, '--stdin'], { input: refs.join('\n') + '\n', allowFailure: true })
  return new Set(text.split('\n').filter(Boolean))
}

// The given commits and all before them, as far as this clone has them. An ID
// fixes the whole history of a commit, so this holds wherever the clone came from.
export async function reachableFrom(path, shas, week) {
  const asked = shas.filter((sha) => /^[0-9a-f]{40,64}$/.test(sha))
  if (!asked.length) return []
  const check = await git(path, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: asked.join('\n') + '\n', allowFailure: true })
  const here = check.split('\n').filter((line) => line.endsWith(' commit')).map((line) => line.split(' ')[0])
  if (!here.length) return []
  const text = await git(path, ['rev-list', `--since-as-filter=${week.start.toISOString()}`, '--stdin'], { input: here.join('\n') + '\n', allowFailure: true })
  return text.split('\n').filter(Boolean)
}

export async function lastFetch(path) {
  const dir = (await git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { allowFailure: true })).trim()
  try { return (await stat(join(dir, 'FETCH_HEAD'))).mtime.toISOString() } catch { return null }
}

const FILE_LIMIT = 3000

export function clip(text, limit) {
  if (text.length <= limit) return text
  return `${text.slice(0, limit).toWellFormed()}\n[cut]`
}

// Extracts of a commit's changes. Secrets are removed before cutting, so a cut
// cannot leave half of one that is no longer recognised.
export async function readDiff(path, commit, limit) {
  let out = ''
  const files = commit.files.filter((f) => f.add + f.del > 0 && mayShowDiff(f.path)).sort((a, b) => b.add + b.del - a.add - a.del).slice(0, 10)
  for (const file of files) {
    const left = limit - out.length
    if (left < 200) break
    const patch = await git(path, ['show', '--format=', '--unified=1', ...PATCH, commit.sha, '--', `:(top,literal)${file.path}`], { allowFailure: true })
    out += cleanPatch(file.path, patch, Math.min(FILE_LIMIT, left))
  }
  return out
}

export function cleanPatch(path, patch, limit) {
  const hunks = patch.slice(Math.max(0, patch.search(/^@@/m)))
  return hunks ? `--- ${path}\n${clip(redact(hunks), limit)}\n` : ''
}
