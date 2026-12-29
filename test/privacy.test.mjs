import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, publicRepo, pull } from './fixture.mjs'

const sentFor = (fx, ...kinds) => fx.requests().filter((r) => kinds.includes(r.kind)).map((r) => r.input).join('\n')

async function week(t, settings, extra = {}) {
  const fx = fixture(t, { settings, repos: [publicRepo('me/open'), { ...publicRepo('me/closed'), visibility: 'PRIVATE' }], ...extra })
  fx.repo('open', 'me/open')
  fx.commit('open', 'PUSHEDMARK feature', { files: { 'pushed.js': 'PUSHEDDIFF\n' } })
  fx.push('open')
  fx.git('open', ['checkout', '-qb', 'BRANCHMARK'])
  fx.commit('open', 'UNPUSHEDMARK idea\n\nUNPUSHEDBODY', { date: '2026-03-03T13:00:00-06:00', files: { 'UNPUSHEDFILE.js': 'UNPUSHEDDIFF\n' } })
  for (const [name, remote] of [['closed', 'me/closed'], ['LOCALMARK', null], ['gone', 'me/GONEMARK']]) {
    fx.repo(name, remote)
    fx.commit(name, `PRIVATEMARK ${name}\n\nPRIVATEBODY`, { files: { 'PRIVATEFILE.js': 'PRIVATEDIFF\n' } })
    if (remote) fx.push(name)
  }
  const { code, err } = await fx.run(['run', '--week', '2026-03-03'])
  assert.equal(code, 0, err)
  const drafted = await fx.run(['draft', '--answers', '-'], { input: '["ANSWERMARK", ""]' })
  return { fx, drafted }
}

// Most of the time goes to starting programs, so the tests overlap.
describe('privacy', { concurrency: 4 }, () => {
test('private and unpushed work never reaches the questions or the article', async (t) => {
  const { fx, drafted } = await week(t, {})
  assert.equal(drafted.code, 0, drafted.err)
  assert.deepEqual(fx.requests().slice(-2).map((r) => r.kind), ['questions', 'article'])
  const sent = sentFor(fx, 'questions', 'article')
  assert.doesNotMatch(sent, /PRIVATE|UNPUSHED|LOCALMARK|GONEMARK|BRANCHMARK|closed/)
  assert.match(sent, /PUSHEDMARK/)
  assert.match(sent, /PUSHEDDIFF/)
  assert.match(sentFor(fx, 'article'), /ANSWERMARK/)
})

test('the rundown covers private work, without its code unless switched on', async (t) => {
  const { fx } = await week(t, {})
  const sent = sentFor(fx, 'rundown')
  for (const mark of ['PRIVATEMARK closed', 'PRIVATEMARK LOCALMARK', 'PRIVATEBODY', 'UNPUSHEDMARK']) assert.match(sent, new RegExp(mark))
  assert.doesNotMatch(sent, /PRIVATEDIFF|UNPUSHEDDIFF/)
  const { fx: on } = await week(t, { 'me/closed': { diffs: true } })
  assert.match(sentFor(on, 'rundown'), /PRIVATEDIFF/)
  assert.doesNotMatch(sentFor(on, 'questions', 'article'), /PRIVATE/)
})

test('switching a repo on or off is obeyed', async (t) => {
  const { fx } = await week(t, { 'me/closed': { article: true }, 'me/open': { article: false } })
  const sent = sentFor(fx, 'questions', 'article')
  assert.match(sent, /PRIVATEMARK closed/)
  assert.doesNotMatch(sent, /PUSHEDMARK|LOCALMARK|GONEMARK/)
  const { fx: ignored } = await week(t, { 'me/closed': { ignore: true } })
  assert.doesNotMatch(sentFor(ignored, 'rundown', 'questions', 'article'), /PRIVATEMARK closed/)
})

test('the default setting allows pushed work only', async (t) => {
  const { fx } = await week(t, { 'me/open': { article: false } })
  assert.equal(sentFor(fx, 'questions', 'article'), '')
  assert.equal((await fx.run(['repo', 'open', '--article', 'default'])).code, 0)
  assert.equal((await fx.run(['run', '--week', '2026-03-03'])).code, 0)
  assert.match(sentFor(fx, 'questions'), /PUSHEDMARK feature/)
  assert.doesNotMatch(sentFor(fx, 'questions'), /UNPUSHED/)
})

test('switching off after collecting, by the name of a fork, still applies to the draft', async (t) => {
  const base = publicRepo('them/tool')
  const fx = fixture(t, { repos: [base, publicRepo('me/tool', { isFork: true, parent: { nameWithOwner: 'them/tool' } })],
    pulls: [pull({ number: 4, title: 'Fix', baseRepository: base, headRepository: { nameWithOwner: 'me/tool' } })] })
  fx.repo('tool', 'me/tool')
  fx.commit('tool', 'work')
  fx.push('tool')
  await fx.run(['run', '--week', '2026-03-03'])
  assert.equal((await fx.run(['repo', 'me/tool', '--article', 'off'])).code, 0)
  const { code, err } = await fx.run(['draft', '--no-answers'])
  assert.equal(code, 1)
  assert.match(err, /Nothing from this week/)
  assert.equal(sentFor(fx, 'article'), '')
})

test('without GitHub nothing counts as public, and the result says it is partial', async (t) => {
  const { fx, drafted } = await week(t, {}, { fail: true })
  assert.equal(drafted.code, 1)
  assert.equal(sentFor(fx, 'questions', 'article'), '')
  const evidence = fx.json('weeks/2026-03-06/evidence.json')
  assert.equal(evidence.partial, true)
  assert.equal(evidence.totals.commits, 5)
  assert.match(evidence.warnings[0], /not logged in/)
})

test('a missing gh is handled the same way', async (t) => {
  const fx = fixture(t)
  fx.repo('a')
  fx.commit('a', 'one')
  const { code, out } = await fx.run(['run', '--week', '2026-03-03'], { env: { WEEKLOG_GH: '/nonexistent/gh' } })
  assert.equal(code, 0)
  assert.match(out, /Partial/)
})

test('secrets, email addresses and excluded files are never sent or saved', async (t) => {
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuv'
  const fx = fixture(t, { repos: [publicRepo('me/open')] })
  fx.repo('open', 'me/open')
  fx.commit('open', `Use ${key}\n\nAsk someone@example.test\nCo-Authored-By: Pair <pair@example.test>`, { files: {
    '.env': 'NOTSENT=ENVVALUE\n', 'config/prod.env': 'X=ENVVALUE\n', 'package-lock.json': '{"LOCKVALUE":1}\n',
    'app.js': 'const password = "hunter2hunter2"\nconst url = "postgres://bob:dbpassw0rd@host/x"\nconst SAFE = 1\n',
    'deep.txt': `${'x'.repeat(2990)}\nAKIAABCDEFGHIJKLMNOP\n`,
    'id.txt': '-----BEGIN RSA PRIVATE KEY-----\nKEYVALUE\n-----END RSA PRIVATE KEY-----\n',
  } })
  fx.push('open')
  const evidence = JSON.stringify(await fx.evidence())
  for (const text of [evidence, sentFor(fx, 'rundown', 'questions')]) {
    assert.doesNotMatch(text, /sk-ant|ENVVALUE|LOCKVALUE|hunter2|dbpassw0rd|AKIA|KEYVALUE|example\.test|Pair/)
    assert.match(text, /const SAFE = 1/)
  }
})

test('Claude gets no tools, and commit text is not on its command line', async (t) => {
  const { fx } = await week(t, {})
  for (const { args } of fx.requests()) {
    assert.ok(args.includes('--tools=') && args.includes('--safe-mode') && args.includes('--strict-mcp-config'))
    assert.doesNotMatch(args.join(' '), /MARK/)
  }
})
})
