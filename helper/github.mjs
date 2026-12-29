import { each, run } from './exec.mjs'
import { inWeek } from './week.mjs'

const GH = process.env.WEEKLOG_GH || 'gh'
const seconds = (date) => date.toISOString().replace(/\.\d+Z$/, 'Z')
const DETAIL_LIMIT = 60

async function api(args, input) {
  const result = await run(GH, ['api', ...args], { input, timeout: 30_000 })
  let body = null
  try { body = JSON.parse(result.stdout) } catch {}
  return { result, body }
}

const problem = ({ result, body }) => new Error(result.failure ?? (body?.errors?.[0]?.message || result.stderr.split('\n')[0] || 'no answer from GitHub'))

async function rest(args) {
  const answer = await api(args)
  if (!answer.result.ok || !answer.body) throw problem(answer)
  return answer.body
}

async function graphql(query, variables = {}, { partial = false } = {}) {
  const answer = await api(['graphql', '--input', '-'], JSON.stringify({ query, variables }))
  // gh exits with 1 when any part failed, such as one deleted repo among many.
  if (!answer.body?.data || (!partial && (answer.body.errors || !answer.result.ok))) throw problem(answer)
  return answer.body.data
}

export async function viewer() {
  const user = await rest(['user'])
  return { login: user.login, emails: [`${user.id}+${user.login}@users.noreply.github.com`, `${user.login}@users.noreply.github.com`].map((e) => e.toLowerCase()) }
}

const REPO = 'nameWithOwner visibility isFork parent { nameWithOwner }'

// Facts by lowercase name asked for. A repo that cannot be read is absent, and
// callers must treat it as not public.
export async function repoFacts(names) {
  const facts = new Map()
  for (let at = 0; at < names.length; at += 50) {
    const batch = names.slice(at, at + 50)
    const fields = batch.map((full, i) => {
      const [owner, name] = full.split('/')
      return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${REPO} }`
    })
    const data = await graphql(`query Repos { ${fields.join('\n')} }`, {}, { partial: true })
    batch.forEach((full, i) => {
      const r = data[`r${i}`]
      if (r) facts.set(full.toLowerCase(), { name: r.nameWithOwner, visibility: r.visibility, parent: r.parent?.nameWithOwner ?? null })
    })
  }
  return facts
}

async function search(name, query, fields) {
  const nodes = []
  let after = null
  for (let page = 0; page < 10; page++) {
    const { search: found } = await graphql(
      `query ${name}($q: String!, $after: String) { search(query: $q, type: ISSUE, first: 30, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${fields} } } }`, { q: query, after })
    nodes.push(...found.nodes.filter((n) => n?.url))
    if (!found.pageInfo.hasNextPage) break
    after = found.pageInfo.endCursor
  }
  return nodes
}

export async function pulls(login, week) {
  const range = `${seconds(week.start)}..${seconds(week.end)}`
  const byUrl = new Map()
  const lists = await Promise.all(['created', 'merged', 'closed'].map((event) =>
    search('Pulls', `is:pr author:${login} ${event}:${range}`,
      `... on PullRequest { number title body url state createdAt mergedAt closedAt additions deletions changedFiles
        baseRepository { nameWithOwner visibility } headRepository { nameWithOwner }
        mergeCommit { oid } commits(first: 100) { nodes { commit { oid } } } }`)))
  for (const n of lists.flat()) byUrl.set(n.url, n)
  // A search range includes its last second; a week does not.
  return [...byUrl.values()].flatMap((n) => {
    if (!n.baseRepository) return []
    const events = []
    if (inWeek(n.createdAt, week)) events.push('opened')
    if (n.mergedAt && inWeek(n.mergedAt, week)) events.push('merged')
    else if (n.closedAt && !n.mergedAt && inWeek(n.closedAt, week)) events.push('closed without merging')
    return events.length ? [{
      number: n.number, title: n.title, body: n.body ?? '', url: n.url, events, date: n.mergedAt ?? n.closedAt ?? n.createdAt,
      add: n.additions, del: n.deletions, changedFiles: n.changedFiles,
      repo: n.baseRepository.nameWithOwner, visibility: n.baseRepository.visibility, head: n.headRepository?.nameWithOwner ?? null,
      mergeCommit: n.mergeCommit?.oid ?? null, commits: n.commits.nodes.map((c) => c.commit.oid),
    }] : []
  })
}

export async function issues(login, week) {
  const nodes = await search('Issues', `is:issue author:${login} created:${seconds(week.start)}..${seconds(week.end)}`,
    '... on Issue { number title body url state createdAt repository { nameWithOwner visibility } }')
  return nodes.filter((n) => inWeek(n.createdAt, week)).map((n) => ({
    number: n.number, title: n.title, body: n.body ?? '', url: n.url, date: n.createdAt, repo: n.repository.nameWithOwner, visibility: n.repository.visibility,
  }))
}

export async function reviews(week) {
  const data = await graphql(`query Reviews($from: DateTime!, $to: DateTime!) { viewer { contributionsCollection(from: $from, to: $to) {
    pullRequestReviewContributions(first: 100) { nodes { occurredAt pullRequest { number title url repository { nameWithOwner visibility } } } } } } }`,
  { from: week.start.toISOString(), to: week.end.toISOString() })
  const byUrl = new Map()
  for (const n of data.viewer.contributionsCollection.pullRequestReviewContributions.nodes) {
    if (!n?.pullRequest || !inWeek(n.occurredAt, week)) continue
    const pr = n.pullRequest
    byUrl.set(pr.url, { number: pr.number, title: pr.title, url: pr.url, date: n.occurredAt, repo: pr.repository.nameWithOwner, visibility: pr.repository.visibility })
  }
  return [...byUrl.values()]
}

// GitHub's commit search covers default branches only, and not forks.
export async function commits(login, week) {
  const found = []
  for (let page = 1; page <= 10; page++) {
    const body = await rest(['--method', 'GET', 'search/commits', '-f', `q=author:${login} author-date:${seconds(week.start)}..${seconds(week.end)}`,
      '-F', 'per_page=100', '-F', `page=${page}`])
    for (const item of body.items) {
      if (!inWeek(item.commit.author.date, week) || (item.parents?.length ?? 1) > 1) continue
      const [subject, ...rest] = item.commit.message.trim().split('\n')
      found.push({
        sha: item.sha, date: new Date(item.commit.author.date).toISOString(), committed: new Date(item.commit.committer?.date ?? item.commit.author.date).toISOString(),
        subject, body: rest.join('\n').trim(), repo: item.repository.full_name, files: [], patchId: '',
      })
    }
    if (body.items.length < 100) break
  }
  return found
}

// File lists and patches for commits that have no local copy.
export async function commitDetails(list) {
  let missing = 0
  await each(list, 6, async (commit, i) => {
    try {
      if (i >= DETAIL_LIMIT) throw new Error('limit')
      const body = await rest([`repos/${commit.repo}/commits/${commit.sha}`])
      commit.files = (body.files ?? []).map((f) => ({ path: f.filename, add: f.additions, del: f.deletions }))
      commit.patches = new Map((body.files ?? []).filter((f) => f.patch).map((f) => [f.filename, f.patch]))
    } catch { missing++ }
  })
  return missing
}
