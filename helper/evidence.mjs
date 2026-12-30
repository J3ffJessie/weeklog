import { each } from './exec.mjs'
import * as github from './github.mjs'
import { cleanPatch, clip, describeRepo, findRepos, git, lastFetch, pushedCommits, reachableFrom, readCommits, readDiff } from './local.mjs'
import { mayShowDiff, redact, withoutTrailers } from './redact.mjs'
import { homedir } from 'node:os'

const REPO_DIFF_LIMIT = 40_000
const THIN_DIFF = 12_000
const EXPLAINED_DIFF = 3_000
const BODY_LIMIT = 4_000
const FILES_LISTED = 40
// 2: public means that GitHub confirmed it, not only that the clone says so.
export const EVIDENCE_VERSION = 2

const lower = (s) => s.toLowerCase()
const short = (path) => path.startsWith(homedir() + '/') ? '~' + path.slice(homedir().length) : path

// Every local repo with what GitHub says about its remotes.
export async function surveyRepos(config, warnings) {
  const repos = await each(await findRepos(config.roots, config.depth), 6, describeRepo)
  let me = null
  let facts = new Map()
  try {
    me = await github.viewer()
    const names = [...new Set(repos.flatMap((r) => r.remotes).filter((r) => r.github).map((r) => lower(r.github)))]
    facts = await github.repoFacts(names)
  } catch (error) {
    warnings.push(`GitHub could not be read (${error.message}). Only local commits are included, and no repo counts as public.`)
  }
  for (const repo of repos) {
    const known = repo.remotes.map((r) => ({ remote: r.name, fact: r.github && facts.get(lower(r.github)) })).filter((r) => r.fact)
    const main = known.find((r) => r.remote === 'origin') ?? known[0]
    const named = repo.remotes.find((r) => r.name === 'origin' && r.github) ?? repo.remotes.find((r) => r.github)
    repo.name = main?.fact.name ?? named?.github ?? short(repo.path)
    repo.parent = main?.fact.parent ?? null
    repo.visibility = main ? lower(main.fact.visibility) : named ? 'unknown' : 'local'
    repo.publicRemotes = known.filter((r) => r.fact.visibility === 'PUBLIC').map((r) => ({ remote: r.remote, name: r.fact.name }))
  }
  return { repos, me }
}

// Settings match on any of a repo's names: its own, its parent's, or its folder.
export function settingFor(config, aliases) {
  const wanted = new Set([...aliases].map(lower))
  const all = Object.entries(config.repos ?? {}).filter(([name]) => wanted.has(lower(name))).map(([, value]) => value)
  const article = all.some((s) => s.article === false) ? false : all.some((s) => s.article === true) ? true : null
  return { article, diffs: all.some((s) => s.diffs === true) && !all.some((s) => s.diffs === false), ignore: all.some((s) => s.ignore === true) }
}

export async function collect(config, week) {
  const warnings = []
  const { repos, me } = await surveyRepos(config, warnings)
  const extra = [...(config.emails ?? []).map(lower), ...(me?.emails ?? [])]
  const global = (await git(homedir(), ['config', '--global', 'user.email'], { allowFailure: true })).trim().toLowerCase()

  const commits = [] // one per copy found; merged below
  const claims = new Map() // public repo -> commits that may be in it
  const claim = (name, sha) => claims.set(name, (claims.get(name) ?? new Set()).add(sha))
  for (const repo of repos) {
    try {
      const emails = new Set([...extra, global, repo.email].filter(Boolean))
      const found = await readCommits(repo.path, week, emails)
      const mine = new Set(found.map((c) => c.sha))
      for (const { remote, name } of found.length ? repo.publicRemotes : []) {
        for (const sha of await pushedCommits(repo.path, [remote], week)) if (mine.has(sha)) claim(name, sha)
      }
      for (const c of found) commits.push({ ...c, repo: repo.name, path: repo.path, publicIn: null })
    } catch (error) {
      warnings.push(`${short(repo.path)} could not be read: ${redact(error.message)}`)
    }
  }

  let pulls = [], issues = [], reviews = []
  if (me) {
    const attempt = async (what, work) => {
      try { return await work() } catch (error) { warnings.push(`GitHub ${what} could not be read (${error.message}).`); return [] }
    }
    let remote
    ;[pulls, issues, reviews, remote] = await Promise.all([
      attempt('pull requests', () => github.pulls(me.login, week)),
      attempt('issues', () => github.issues(me.login, week)),
      attempt('reviews', () => github.reviews(week)),
      attempt('commits', () => github.commits(me.login, week)),
    ])
    const names = [...new Set(remote.map((c) => lower(c.repo)))]
    let facts = new Map()
    if (names.length) facts = await attempt('repo visibility', () => github.repoFacts(names))
    if (Array.isArray(facts)) facts = new Map()
    const local = new Set(commits.map((c) => c.sha))
    const only = []
    for (const c of remote) {
      const fact = facts.get(lower(c.repo))
      if (fact?.visibility === 'PUBLIC') claim(fact.name, c.sha)
      if (!local.has(c.sha)) only.push({ ...c, repo: fact?.name ?? c.repo, visibility: fact ? lower(fact.visibility) : 'unknown', path: null, publicIn: null })
    }
    const unread = await github.commitDetails(only)
    if (unread) warnings.push(`${unread} commits found only on GitHub are listed without their files.`)
    commits.push(...only)
  }

  for (const [name, shas] of claims) {
    try {
      const confirmed = await confirmPublic(name, shas, commits, week)
      for (const c of commits) if (confirmed.has(c.sha)) c.publicIn ??= name
    } catch (error) {
      warnings.push(`GitHub did not say what is public in ${name} (${error.message}). Its commits are treated as private.`)
    }
  }

  // A commit in a pull request to a public repo is public even if this clone never fetched it.
  for (const pr of pulls.filter((p) => p.visibility === 'PUBLIC')) {
    const inside = new Set(pr.commits)
    for (const c of commits) if (inside.has(c.sha)) c.publicIn ??= pr.repo
  }

  // Work in a fork belongs with the repo its pull request went to.
  const home = new Map()
  for (const pr of pulls) if (pr.head && lower(pr.head) !== lower(pr.repo)) home.set(lower(pr.head), pr.repo)

  const groups = new Map()
  const group = (name, visibility, path) => {
    const target = home.get(lower(name)) ?? name
    const key = lower(target)
    if (!groups.has(key)) groups.set(key, { name: target, visibility: 'unknown', aliases: new Set(), paths: new Set(), items: [] })
    const g = groups.get(key)
    for (const alias of [name, target, path && short(path), path]) if (alias) { g.aliases.add(alias); g.aliases.add(alias.split('/').at(-1)) }
    if (path) g.paths.add(path)
    if (g.visibility === 'unknown' || lower(name) === key) g.visibility = visibility ?? g.visibility
    return g
  }
  const seen = new Map(repos.map((r) => [r.name, r]))
  for (const c of commits) group(c.repo, seen.get(c.repo)?.visibility ?? c.visibility, c.path).items.push({ type: 'commit', ...c })
  for (const [type, list] of [['pr', pulls], ['issue', issues], ['review', reviews]]) {
    for (const x of list) group(x.repo, lower(x.visibility)).items.push({ type, ...x, publicIn: x.visibility === 'PUBLIC' ? x.repo : null })
  }

  const result = []
  const counters = { commit: 0, pr: 0, issue: 0, review: 0 }
  const letters = { commit: 'C', pr: 'P', issue: 'I', review: 'R' }
  for (const g of [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const setting = settingFor(config, g.aliases)
    if (setting.ignore) continue
    g.items = mergeCopies(g.items).sort((a, b) => a.date.localeCompare(b.date))
    let budget = REPO_DIFF_LIMIT
    // Commits that explain themselves least get the first share of the space.
    const diffs = new Map()
    for (const c of g.items.filter((i) => i.type === 'commit').sort((a, b) => withoutTrailers(a.body).length - withoutTrailers(b.body).length)) {
      if (!(c.publicIn || setting.diffs)) continue
      const limit = Math.min(budget, withoutTrailers(c.body).length < 80 ? THIN_DIFF : EXPLAINED_DIFF)
      const diff = c.path ? await readDiff(c.path, c, limit) : remoteDiff(c, limit)
      budget -= diff.length
      diffs.set(c, diff)
    }
    const items = g.items.map((i) => {
      const isPublic = Boolean(i.publicIn)
      const item = {
        id: letters[i.type] + ++counters[i.type], type: i.type, date: i.date, public: isPublic, article: setting.article ?? isPublic,
        title: clip(redact(i.subject ?? i.title), 300), body: clip(redact(withoutTrailers(i.body)), BODY_LIMIT),
      }
      if (i.type === 'commit') {
        Object.assign(item, {
          sha: i.sha, url: i.publicIn ? `https://github.com/${i.publicIn}/commit/${i.sha}` : null,
          add: i.files.reduce((n, f) => n + f.add, 0), del: i.files.reduce((n, f) => n + f.del, 0), fileCount: i.files.length,
          files: i.files.slice(0, FILES_LISTED).map((f) => ({ ...f, path: redact(f.path) })), diff: diffs.get(i) ?? '',
        })
      } else {
        Object.assign(item, { url: i.url, number: i.number })
        if (i.type === 'pr') Object.assign(item, { events: i.events, add: i.add, del: i.del, fileCount: i.changedFiles })
      }
      return item
    })
    const fetched = []
    for (const path of g.paths) fetched.push({ path: short(path), at: await lastFetch(path) })
    result.push({ name: g.name, aliases: [...g.aliases], visibility: g.visibility, article: setting.article, local: fetched, items })
  }
  return { v: EVIDENCE_VERSION, week: { id: week.id, start: week.start.toISOString(), end: week.end.toISOString() }, partial: warnings.length > 0, warnings, totals: totals(result), repos: result }
}

// A commit is public only if a branch that the public repo has now leads to it.
// What a clone remembers of a remote is not enough: the address may have been
// changed, or the repo replaced, emptied or made private. Whatever cannot be
// confirmed stays private.
async function confirmPublic(name, shas, commits, week) {
  const heads = await github.publicHeads(name)
  const confirmed = new Set()
  if (!heads.length) return confirmed
  for (const path of new Set(commits.filter((c) => c.path && shas.has(c.sha)).map((c) => c.path))) {
    for (const sha of await reachableFrom(path, heads, week)) if (shas.has(sha)) confirmed.add(sha)
  }
  // Branches this clone has not fetched, and commits it does not have.
  const left = new Set([...shas].filter((sha) => !confirmed.has(sha)))
  if (left.size) for (const sha of await github.inHistory(name, heads, week.start, left)) confirmed.add(sha)
  return confirmed
}

function remoteDiff(commit, limit) {
  let out = ''
  for (const file of commit.files.filter((f) => mayShowDiff(f.path) && commit.patches?.has(f.path))) {
    if (limit - out.length < 200) break
    out += cleanPatch(file.path, commit.patches.get(file.path), Math.min(3000, limit - out.length))
  }
  return out
}

// The same work can appear several times: in two clones, rebased, or squashed
// by a merged pull request. Keep one copy, and the public one if there is one.
export function mergeCopies(items) {
  let commits = items.filter((i) => i.type === 'commit')
  const others = items.filter((i) => i.type !== 'commit')
  const bySha = new Map()
  for (const c of commits) {
    const first = bySha.get(c.sha)
    if (first) first.publicIn ??= c.publicIn
    else bySha.set(c.sha, c)
  }
  for (const pr of others.filter((i) => i.type === 'pr' && i.mergeCommit)) {
    const merged = bySha.get(pr.mergeCommit)
    const originals = pr.commits.filter((sha) => sha !== pr.mergeCommit && bySha.has(sha))
    if (!merged || !originals.length) continue
    if (merged.publicIn && !originals.every((sha) => bySha.get(sha).publicIn)) originals.forEach((sha) => bySha.delete(sha))
    else bySha.delete(merged.sha)
  }
  // Rebasing keeps the author date. Public copies come first, then the newest.
  commits = [...bySha.values()].sort((a, b) => Boolean(b.publicIn) - Boolean(a.publicIn) || b.committed.localeCompare(a.committed))
  const kept = []
  for (const c of commits) {
    if (!kept.some((k) => k.date === c.date && (k.subject === c.subject || (k.patchId && k.patchId === c.patchId)))) kept.push(c)
  }
  return [...kept, ...others]
}

export function totals(repos) {
  const items = repos.flatMap((r) => r.items)
  const commits = items.filter((i) => i.type === 'commit')
  const count = (type) => items.filter((i) => i.type === type).length
  return {
    repos: repos.length, commits: commits.length, added: commits.reduce((n, c) => n + c.add, 0), deleted: commits.reduce((n, c) => n + c.del, 0),
    pulls: count('pr'), issues: count('issue'), reviews: count('review'),
  }
}
