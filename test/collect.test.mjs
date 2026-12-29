import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, publicRepo, pull } from './fixture.mjs'

const titles = (evidence) => evidence.repos.flatMap((r) => r.items.map((i) => i.title)).sort()

// Most of the time goes to starting programs, so the tests overlap.
describe('collecting', { concurrency: 4 }, () => {
test('a public repo is recognised whatever its remote is called', async (t) => {
  const fx = fixture(t, { repos: [publicRepo('me/App')] })
  fx.repo('app', 'me/App', 'App')
  const sha = fx.commit('app', 'Updates')
  fx.push('app', 'App')
  const [repo] = (await fx.evidence()).repos
  assert.equal(repo.visibility, 'public')
  assert.equal(repo.items[0].url, `https://github.com/me/App/commit/${sha}`)
  assert.match(repo.items[0].diff, /Updates/)
})

test('only my own commits count; stashes and merges do not', async (t) => {
  const fx = fixture(t)
  fx.repo('a')
  fx.commit('a', 'mine')
  fx.commit('a', 'mine by noreply', { email: '7+me@users.noreply.github.com', date: '2026-03-03T12:01:00-06:00' })
  fx.commit('a', 'theirs', { email: 'other@example.test', date: '2026-03-03T12:02:00-06:00' })
  fx.git('a', ['checkout', '-qb', 'side', 'HEAD~1'])
  fx.commit('a', 'on a branch', { date: '2026-03-03T12:03:00-06:00', files: { 'b.txt': 'b' } })
  fx.git('a', ['merge', '-q', '--no-ff', '-m', 'merged', 'main'], { GIT_AUTHOR_DATE: '2026-03-03T12:04:00-06:00', GIT_COMMITTER_DATE: '2026-03-03T12:04:00-06:00' })
  fx.file('code/a/a.txt', 'stashed')
  fx.git('a', ['stash', 'push', '-m', 'stashed work'], { GIT_AUTHOR_DATE: '2026-03-03T12:05:00-06:00', GIT_COMMITTER_DATE: '2026-03-03T12:05:00-06:00' })
  assert.deepEqual(titles(await fx.evidence()), ['mine', 'mine by noreply', 'on a branch'])
})

test('a commit on the boundary is in one week only, across a clock change', async (t) => {
  const fx = fixture(t)
  fx.repo('a')
  // Clocks in Chicago go forward on 8 March 2026.
  fx.commit('a', 'before', { date: '2026-03-06T15:59:59-06:00' })
  fx.commit('a', 'on it', { date: '2026-03-06T16:00:00-06:00' })
  fx.commit('a', 'late', { date: '2026-03-13T15:59:59-05:00' })
  fx.commit('a', 'next', { date: '2026-03-13T16:00:00-05:00' })
  assert.deepEqual(titles(await fx.evidence(['--week', '2026-03-05'])), ['before'])
  assert.deepEqual(titles(await fx.evidence(['--week', '2026-03-10'])), ['late', 'on it'])
  assert.deepEqual(titles(await fx.evidence(['--week', '2026-03-14'])), ['next'])
})

test('rebased, reworded and doubly cloned commits count once, and old work rebased now does not count', async (t) => {
  const fx = fixture(t)
  fx.repo('a')
  fx.commit('a', 'base', { date: '2026-01-01T12:00:00-06:00' })
  fx.git('a', ['checkout', '-qb', 'old'])
  fx.commit('a', 'ancient', { date: '2026-01-02T12:00:00-06:00', files: { 'z.txt': 'z' } })
  fx.commit('a', 'one', { files: { 'b.txt': 'b' } })
  fx.commit('a', 'two', { date: '2026-03-03T13:00:00-06:00', files: { 'c.txt': 'c' } })
  fx.git('a', ['checkout', '-qb', 'new', 'main'])
  const later = { GIT_COMMITTER_DATE: '2026-03-04T12:00:00-06:00' }
  fx.git('a', ['cherry-pick', 'old~2', 'old~1', 'old'], later)
  fx.git('a', ['commit', '-q', '--amend', '-m', 'two, reworded'], later)
  fx.git('.', ['clone', '-q', 'a', 'copy'])
  const evidence = await fx.evidence()
  assert.deepEqual(titles(evidence.repos[0] ? { repos: [evidence.repos[0]] } : evidence), ['one', 'two, reworded'])
})

test('a fork is listed under the repo its pull request went to', async (t) => {
  const base = publicRepo('them/tool')
  const fx = fixture(t, { repos: [base, publicRepo('me/tool', { isFork: true, parent: { nameWithOwner: 'them/tool' } })],
    pulls: [pull({ number: 4, title: 'Fix it', baseRepository: base, headRepository: { nameWithOwner: 'me/tool' } })] })
  fx.repo('tool', 'me/tool')
  fx.commit('tool', 'work')
  fx.push('tool')
  const { repos } = await fx.evidence()
  assert.equal(repos.length, 1)
  assert.equal(repos[0].name, 'them/tool')
  assert.deepEqual(repos[0].items.map((i) => i.type).sort(), ['commit', 'pr'])
  assert.deepEqual(repos[0].items.find((i) => i.type === 'pr').events, ['opened'])
})

test('GitHub adds commits that are not here, and a squash does not count twice', async (t) => {
  const base = publicRepo('me/app')
  const remote = (sha, message) => ({ sha, commit: { message, author: { date: '2026-03-04T12:00:00Z' } }, repository: { full_name: 'me/app' }, parents: [{}] })
  const squash = 'a'.repeat(40)
  const github = { repos: [base, publicRepo('me/elsewhere')], commits: [remote(squash, 'Feature (#2)'), { ...remote('b'.repeat(40), 'far away'), repository: { full_name: 'me/elsewhere' } }],
    details: { ['b'.repeat(40)]: { files: [{ filename: 'x.js', additions: 2, deletions: 1, patch: '@@ -1 +1 @@\n+remote line' }] } } }
  const fx = fixture(t, github)
  fx.repo('app', 'me/app')
  const sha = fx.commit('app', 'feature work')
  const pr = pull({ number: 2, title: 'Feature', baseRepository: base, shas: [sha], mergeCommit: { oid: squash }, state: 'MERGED', mergedAt: '2026-03-04T12:00:00Z' })
  fx.file('github.json', JSON.stringify({ ...github, pulls: [pr] }))
  const evidence = await fx.evidence()
  assert.deepEqual(titles(evidence), ['Feature', 'far away', 'feature work'])
  assert.equal(evidence.repos.find((r) => r.name === 'me/app').items.find((i) => i.type === 'commit').public, true)
  const far = evidence.repos.find((r) => r.name === 'me/elsewhere').items[0]
  assert.equal(far.add, 2)
  assert.match(far.diff, /remote line/)
})

test('collecting leaves repos exactly as they were', async (t) => {
  const fx = fixture(t, { repos: [publicRepo('me/a')] })
  fx.repo('a', 'me/a')
  fx.commit('a', 'one')
  fx.push('a')
  fx.file('code/a/untracked', 'x')
  const state = () => {
    const dir = join(fx.root, 'code/a')
    return readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort()
      .map((p) => `${p} ${statSync(p).mtimeMs} ${readFileSync(p).toString('hex')}`)
  }
  const before = state()
  await fx.evidence()
  assert.deepEqual(state(), before)
})

test('a repo cannot make git run programs', async (t) => {
  const fx = fixture(t, { repos: [publicRepo('me/a')] })
  fx.repo('a', 'me/a')
  fx.commit('a', 'one', { files: { 'x.txt': 'x\n', '.gitattributes': '*.txt diff=evil\n' } })
  fx.push('a')
  for (const [key, name] of [['diff.evil.textconv', 'textconv'], ['diff.evil.command', 'command'], ['diff.external', 'external'], ['core.fsmonitor', 'fsmonitor']]) fx.git('a', ['config', key, `touch ${fx.root}/ran-${name};cat`])
  await fx.evidence()
  assert.deepEqual(readdirSync(fx.root).filter((n) => n.startsWith('ran-')), [])
})

test('empty, broken and unusual repos do not stop a run', async (t) => {
  const fx = fixture(t)
  fx.repo('empty')
  fx.file('code/broken/.git', 'gitdir: /nonexistent')
  fx.repo('group/nested')
  fx.commit('group/nested', 'odd names', { files: { 'with space é\n.txt': 'x\n', '[a]*.txt': 'y\n' } })
  const evidence = await fx.evidence()
  assert.deepEqual(titles(evidence), ['odd names'])
  assert.equal(evidence.repos[0].items[0].fileCount, 2)
})
})
