import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { repeated } from '../helper/samples.mjs'
import { checkLinks } from '../helper/write.mjs'
import { redact } from '../helper/redact.mjs'
import { githubName } from '../helper/local.mjs'
import { fixture, publicRepo } from './fixture.mjs'

async function ready(t) {
  const fx = fixture(t, { repos: [publicRepo('me/open')] })
  fx.repo('open', 'me/open')
  fx.commit('open', 'one <img src=x> *bold*')
  fx.push('open')
  return fx
}
const run = (fx) => fx.run(['run', '--week', '2026-03-03'])
const draft = (fx) => fx.run(['draft', '--no-answers'])

// Most of the time goes to starting programs, so the tests overlap.
describe('writing', { concurrency: 4 }, () => {
test('highlights without real evidence are dropped, and counts come from the evidence', async (t) => {
  const fx = await ready(t)
  const { out, err } = await run(fx)
  assert.match(out, /\*\*Real\*\*/)
  assert.doesNotMatch(out, /Invented/)
  assert.match(out, /1 commit in 1 repo, \+1 \/ -0 lines/)
  assert.match(out, /one \\<img src=x\\> \\\*bold\\\*/)
  assert.match(err, /1 highlights without valid evidence/)
})

test('a repo missing from the reply is reported, and evidence cannot cross repos', async (t) => {
  const fx = await ready(t)
  fx.repo('other')
  fx.commit('other', 'elsewhere')
  fx.reply({ rundown: { repos: [{ repo: 'me/open', summary: 'S', highlights: [{ title: 'Crossed', detail: 'D', evidence: ['C1'] }] }] } })
  const { code, out } = await run(fx)
  assert.equal(code, 1)
  assert.match(out, /other: left out of the reply/)
  assert.doesNotMatch(out, /Crossed/)
})

test('drafting twice keeps the first draft, with private file modes', async (t) => {
  const fx = await ready(t)
  await run(fx)
  const first = (await draft(fx)).out.trim()
  writeFileSync(first, 'edited by me')
  const second = (await draft(fx)).out.trim()
  assert.match(second, /article-2\.md$/)
  assert.equal(readFileSync(first, 'utf8'), 'edited by me')
  assert.equal(statSync(second).mode & 0o777, 0o600)
  assert.equal(statSync(fx.data('weeks')).mode & 0o777, 0o700)
  await run(fx)
  assert.equal(readFileSync(first, 'utf8'), 'edited by me')
})

test('when Claude fails the evidence is kept and the error is clear', async (t) => {
  const fx = await ready(t)
  for (const [reply, message] of [['limit', /usage limit reached/], [{ nope: 1 }, /wrong form/]]) {
    fx.reply({ rundown: reply })
    const { code, out } = await run(fx)
    assert.equal(code, 1)
    assert.match(out, message)
    assert.match(out, /one \\<img/)
    assert.equal(fx.json('weeks/2026-03-06/evidence.json').totals.commits, 1)
    assert.equal(fx.json('status.json').state, 'problem')
  }
  fx.reply({ article: 'limit' })
  await run(fx)
  const { code, err } = await draft(fx)
  assert.equal(code, 1)
  assert.match(err, /usage limit reached/)
  const missing = await fx.run(['run', '--week', '2026-03-03'], { env: { WEEKLOG_CLAUDE: '/nonexistent/claude' } })
  assert.equal(missing.code, 1)
  assert.match(missing.out, /not installed/)
})

test('a quiet week makes no request', async (t) => {
  const fx = await ready(t)
  const { code, out } = await fx.run(['run', '--week', '2025-01-01'])
  assert.equal(code, 0)
  assert.match(out, /No activity found/)
  assert.equal(fx.requests().length, 0)
})

test('a dry run sends and saves nothing', async (t) => {
  const fx = await ready(t)
  const { out } = await fx.run(['run', '--week', '2026-03-03', '--dry-run'])
  assert.equal(JSON.parse(out).rundownRequests.length, 1)
  assert.equal(fx.requests().length, 0)
  assert.throws(() => statSync(fx.data('weeks')))
})

test('a second run is refused, and a lock left by a dead one is not', async (t) => {
  const fx = await ready(t)
  writeFileSync(fx.data('lock'), String(process.pid))
  assert.match((await run(fx)).err, /in progress/)
  writeFileSync(fx.data('lock'), '99999999')
  assert.equal((await run(fx)).code, 0)
})

test('links that were not in the material are removed from the article', () => {
  const allowed = new Set(['https://github.com/me/open', 'https://github.com/me/open/pull/1'])
  const { body, removed } = checkLinks([
    'See [the PR](https://github.com/me/open/pull/1) and https://github.com/me/open.',
    'Try [this](https://evil.test/x), ![pic](https://evil.test/p.png), <https://evil.test/y> or https://evil.test/z.',
    '<img src="https://evil.test/i"> [Fill in: why] `a[0]` [bad](javascript:alert(1))', '[ref]: https://evil.test/r'].join('\n'), allowed)
  assert.doesNotMatch(body, /evil|javascript/)
  assert.match(body, /\[the PR\]\(https:\/\/github.com\/me\/open\/pull\/1\) and https:\/\/github.com\/me\/open\./)
  assert.match(body, /Try this, pic,/)
  assert.match(body, /\[Fill in: why\] `a\[0\]`/)
  assert.equal(removed.length, 7)
})

test('writing samples go with the article alone, cleaned, and copied text is reported', async (t) => {
  const fx = await ready(t)
  const old = 'My neighbour Zebulon rebuilt the parser twice before breakfast and then again after lunch.'
  const post = `---\ntitle: FRONTMARK\n---\n${old} See [the docs](https://old.test/x), mail me@old.test.\n\n\`\`\`js\nCODEMARK\n\`\`\`\n${'Then I kept going. '.repeat(20)}`
  fx.file('data/samples/post.md', post)
  fx.file('data/samples/short.txt', 'Too short.')
  fx.file('data/samples/post.docx', 'x')
  fx.file('data/samples/no-ending', 'An older post with plain words. '.repeat(20))
  fx.file('data/samples/picture', Buffer.from([0x89, 0x50, 0, 0xff]))
  const list = JSON.parse((await fx.run(['samples', '--json'])).out)
  assert.deepEqual([list.files.map((f) => f.name).sort(), list.skipped], [['no-ending', 'post.md'], ['picture', 'post.docx', 'short.txt']])
  await run(fx)
  fx.reply({ article: { title: 'T', body: `Intro. ${old} [docs](https://old.test/x)`, evidence: [] } })
  const { code, err } = await draft(fx)
  assert.equal(code, 0, err)
  assert.match(err, /also in your samples: "my neighbour zebulon/)
  assert.match(err, /Links that were not in your week were removed: https:\/\/old\.test/)
  assert.equal(fx.json('status.json').repeated, 1)
  const [rundown, questions, article] = fx.requests()
  for (const r of [rundown, questions]) assert.doesNotMatch(r.input, /Zebulon|styleSamples/)
  assert.match(article.input, /Zebulon/)
  assert.doesNotMatch(article.input, /FRONTMARK|CODEMARK|old\.test/)
  assert.match((await fx.run(['run', '--week', '2026-03-03', '--dry-run'])).out, /styleSamples/) // it shows all that would be sent
})

test('without samples the request is as before, and at most five are used', async (t) => {
  const fx = await ready(t)
  await run(fx)
  await draft(fx)
  assert.doesNotMatch(fx.requests().at(-1).input, /styleSamples/)
  assert.equal(statSync(fx.data('samples')).mode & 0o777, 0o700)
  for (let i = 0; i < 7; i++) fx.file(`data/samples/${i}.md`, `Post ${i}. ` + 'long words here '.repeat(2000))
  const list = JSON.parse((await fx.run(['samples', '--json'])).out)
  assert.deepEqual([list.files.length, list.skipped.length], [5, 2])
  await draft(fx)
  const { styleSamples } = JSON.parse(fx.requests().at(-1).input)
  assert.equal(styleSamples.length, 5)
  assert.ok(styleSamples.join('').length <= 24_000)
})

test('only text that is not also in the week counts as repeated', () => {
  const line = 'one two three four five six seven eight nine ten'
  assert.deepEqual(repeated(`Start. ${line}! End.`, [line], ''), [line])
  assert.deepEqual(repeated(line, [line], `x ${line} y`), [])
  assert.deepEqual(repeated('one two three four five six seven', [line], ''), [])
})

test('redaction leaves ordinary code and paths alone', () => {
  for (const text of ['const token = readToken(file)', 'src/components/settings/AccountSettingsPanel2/index.tsx', 'if (password === "") return', 'tokens: 12', 'function getSecretFromKeyring() {}',
    '7009b420f72da26c7d7a10a918cbf79656cbeac6']) assert.equal(redact(text), text)
})

test('only real GitHub addresses are recognised', () => {
  for (const url of ['https://github.com/a/b.git', 'git@github.com:a/b.git', 'ssh://git@github.com/a/b', 'https://x@github.com/a/b/']) assert.equal(githubName(url), 'a/b')
  for (const url of ['https://github.com.evil.test/a/b', 'https://gitlab.com/a/b', '/srv/github.com/a/b', 'git@work:a/b.git']) assert.equal(githubName(url), null)
})
})
