const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const data = JSON.parse(readFileSync(join(process.env.FAKE_ROOT, 'github.json'), 'utf8'))
const args = process.argv.slice(3)
const pushed = join(process.env.FAKE_ROOT, 'heads.json')
const FOUND = 'f'.repeat(40) // the head of a branch that holds what the commit search finds
function heads(name) {
  const own = existsSync(pushed) ? Object.values(JSON.parse(readFileSync(pushed, 'utf8'))[name.toLowerCase()] ?? {}) : []
  const found = data.staleSearch ? [] : (data.commits ?? []).filter((c) => c.repository.full_name.toLowerCase() === name.toLowerCase()).map((c) => c.sha)
  return [...own, ...(found.length ? [{ oid: FOUND, history: found }] : [])]
}
const send = (value, code = 0) => { process.stdout.write(JSON.stringify(value)); process.exitCode = code }
if (data.fail) { process.stderr.write('not logged in\n'); process.exit(4) }
if (args[0] === 'user') send({ login: 'me', id: 7 })
else if (args[0].startsWith('repos/')) send(data.details?.[args[0].split('/').at(-1)] ?? { files: [] })
else if (args.includes('search/commits')) send({ items: data.commits ?? [] })
else {
  const { query, variables } = JSON.parse(readFileSync(0, 'utf8'))
  if (query.startsWith('query Repos')) {
    const out = {}
    const errors = []
    for (const [, alias, owner, name] of query.matchAll(/(r\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
      const found = (data.repos ?? []).find((r) => r.nameWithOwner.toLowerCase() === `${owner}/${name}`.toLowerCase())
      out[alias] = found ?? null
      if (!found) errors.push({ message: 'Could not resolve' })
    }
    send({ data: out, ...(errors.length && { errors }) }, errors.length ? 1 : 0)
  } else if (query.startsWith('query Heads') || query.startsWith('query Recent')) {
    if (data.failHeads) { process.stderr.write('timed out\n'); process.exit(1) }
    const repo = (data.repos ?? []).find((r) => r.nameWithOwner.toLowerCase() === `${variables.owner}/${variables.name}`.toLowerCase())
    const all = heads(`${variables.owner}/${variables.name}`)
    const page = { hasNextPage: false, endCursor: null }
    const out = { nameWithOwner: repo?.nameWithOwner, visibility: data.nowPrivate ? 'PRIVATE' : repo?.visibility }
    if (query.startsWith('query Heads')) out.refs = { pageInfo: page, nodes: all.map((h) => ({ target: { oid: h.oid } })) }
    else for (const [, alias, oid] of query.matchAll(/(h\d+): object\(oid: "(\w+)"\)/g)) out[alias] = { history: { pageInfo: page, nodes: all.find((h) => h.oid === oid).history.map((o) => ({ oid: o })) } }
    send({ data: { repository: repo ? out : null } })
  } else if (query.startsWith('query Reviews')) {
    send({ data: { viewer: { contributionsCollection: { pullRequestReviewContributions: { nodes: data.reviews ?? [] } } } } })
  } else {
    const nodes = query.startsWith('query Pulls') ? (variables.q.includes('created:') ? data.pulls : []) : data.issues
    send({ data: { search: { pageInfo: { hasNextPage: false }, nodes: nodes ?? [] } } })
  }
}
