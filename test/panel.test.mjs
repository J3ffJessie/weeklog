import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { fixture, publicRepo } from './fixture.mjs'

const Model = createRequire(import.meta.url)('../PanelModel.js')

async function ready(t, settings) {
  const fx = fixture(t, { repos: [publicRepo('me/open')], settings })
  fx.repo('open', 'me/open')
  fx.commit('open', 'one')
  fx.push('open')
  fx.repo('secret')
  fx.commit('secret', 'hidden')
  const view = async () => JSON.parse((await fx.run(['show', '--json'])).out)
  return { fx, view }
}
const start = (fx, args, options) => fx.run(['start', ...args], options)

describe('panel', { concurrency: 4 }, () => {
test('from nothing to a draft, the way the panel does it', async (t) => {
  const { fx, view } = await ready(t)
  assert.deepEqual(await view(), { v: 1, week: null, status: null, ai: { id: 'claude', name: 'Claude Code', local: false, private: true } })
  assert.equal((await start(fx, ['run', '--week', '2026-03-03'])).code, 0)
  let now = await view()
  assert.equal(now.status.state, 'rundown')
  assert.deepEqual(now.repos.map((r) => [r.name, r.article, r.highlights]), [['~/code/secret', 'none', ['Real']], ['me/open', 'all', ['Real']]])
  assert.equal(now.canDraft, true)
  await fx.run(['seen'])
  assert.equal((await view()).status.seen, true)

  const answers = [{ question: 'Why two?', answer: ' because ' }, { question: 'Not asked', answer: 'x' }, { question: 'Why one?', answer: '' }]
  assert.equal((await fx.run(['answers'], { input: JSON.stringify(answers) })).code, 0)
  assert.deepEqual((await view()).questions, [{ question: 'Why one?', answer: '' }, { question: 'Why two?', answer: 'because' }])
  fx.reply({ article: { title: 'T <b>', body: 'Some words here.\n\n[Fill in: the reason]', evidence: [] } })
  assert.equal((await start(fx, ['draft'])).code, 0)
  assert.match(fx.requests().at(-1).input, /"because"/)
  now = await view()
  assert.equal(now.status.state, 'draft')
  assert.equal(now.status.seen, undefined)
  assert.deepEqual([now.draft.title, now.draft.words, now.draft.gaps], ['T <b>', 3, ['the reason']])
  writeFileSync(now.draft.path, '# Mine\n\nShorter.\n')
  assert.deepEqual((({ title, words, gaps }) => [title, words, gaps])((await view()).draft), ['Mine', 1, []])
})

test('answers survive a draft that fails', async (t) => {
  const { fx, view } = await ready(t)
  fx.reply({ article: 'limit' })
  await start(fx, ['run', '--week', '2026-03-03'])
  await fx.run(['draft', '--answers', '-'], { input: '["kept", ""]' })
  const now = await view()
  assert.equal(now.status.state, 'problem')
  assert.equal(now.status.task, 'draft')
  assert.equal(now.questions[0].answer, 'kept')
})

test('a job that is killed is reported, at once or by the next look', async (t) => {
  const { fx, view } = await ready(t)
  await start(fx, ['run'], { env: { FAKE_KILL: '1' } })
  assert.match((await view()).status.error, /stopped before it finished/)
  await start(fx, ['run'], { env: { FAKE_KILL: '2' } })
  assert.equal((await view()).status.state, 'working') // it may still be starting
  writeFileSync(fx.data('status.json'), JSON.stringify({ ...fx.json('status.json'), at: '2026-01-01T00:00:00Z' }))
  assert.equal((await view()).status.state, 'problem')
})

test('jobs work from a folder with a space in its name, and keep the rundown out of the log', async (t) => {
  const { fx, view } = await ready(t)
  const copy = join(fx.root, 'a copy')
  cpSync(fileURLToPath(new URL('../helper', import.meta.url)), join(copy, 'helper'), { recursive: true })
  spawnSync(process.execPath, [join(copy, 'helper/cli.mjs'), 'start', 'run', '--week', '2026-03-03'], { env: fx.env })
  assert.equal((await view()).status.state, 'rundown')
  assert.match(readFileSync(join(fx.root, 'jobs'), 'utf8'), /StandardOutput=null/)
})

test('a job cannot start twice, and a failed start is shown', async (t) => {
  const { fx, view } = await ready(t)
  writeFileSync(fx.data('lock'), String(process.pid))
  assert.match((await start(fx, ['run'])).err, /in progress/)
  writeFileSync(fx.data('lock'), '')
  assert.equal((await start(fx, ['run'], { env: { WEEKLOG_SYSTEMD_RUN: '/nonexistent' } })).code, 1)
  assert.equal((await view()).status.state, 'problem')
})

test('without Claude the panel still gets the plain list of work', async (t) => {
  const { fx, view } = await ready(t)
  fx.reply({ rundown: 'limit' })
  await start(fx, ['run', '--week', '2026-03-03'])
  const now = await view()
  assert.deepEqual(now.repos.map((r) => r.items), [['hidden'], ['one']])
  assert.equal(now.errors.length, 1)
})

test('switches save the narrowest setting, and turning one off works at once', async (t) => {
  const { fx, view } = await ready(t)
  await start(fx, ['run', '--week', '2026-03-03'])
  const rows = async () => JSON.parse((await fx.run(['repos', '--json'])).out).repos
  const [secret, open] = (await rows()).sort((a, b) => a.name.localeCompare(b.name))
  assert.deepEqual([secret, open].map(Model.feedsArticle), [false, true])
  assert.equal(Model.settingAfterToggle(open), 'off')
  assert.equal(Model.settingAfterToggle(secret), 'on')
  await fx.run(['repo', open.name, '--exact', '--article', 'off'])
  assert.equal((await view()).canDraft, false)
  const [, closed] = (await rows()).sort((a, b) => a.name.localeCompare(b.name))
  assert.equal(Model.feedsArticle(closed), false)
  assert.equal(Model.settingAfterToggle(closed), 'default')
  await fx.run(['repo', secret.name, '--exact', '--article', 'on'])
  assert.equal(Model.settingAfterToggle((await rows()).find((r) => r.name === secret.name)), 'default')
  await start(fx, ['run', '--week', '2026-03-03'])
  assert.deepEqual((await view()).repos.map((r) => r.article), ['all', 'none'])
})

test('the icon follows the status file, whatever is in it', () => {
  const icon = (text) => Model.iconState(Model.parseStatus(text))
  assert.equal(icon(''), 'empty')
  assert.equal(icon('{half'), 'empty')
  assert.equal(icon('[]'), 'empty')
  assert.equal(icon('{"state":"working"}'), 'working')
  assert.equal(icon('{"state":"rundown"}'), 'ready')
  assert.equal(icon('{"state":"draft","seen":true}'), 'idle')
  assert.equal(icon('{"state":"problem"}'), 'problem')
  assert.equal(icon('{"state":"new thing"}'), 'idle')
})

test('replies from the command are read safely', () => {
  assert.deepEqual(Model.parseReply(0, '{"a":1}', ''), { ok: true, data: { a: 1 }, error: '' })
  assert.equal(Model.parseReply(0, '', '').ok, true)
  assert.equal(Model.parseReply(0, 'junk', '').ok, false)
  assert.equal(Model.parseReply(1, '', 'Collecting...\nweeklog: It broke\n').error, 'It broke')
})

test('every string the panel uses exists', () => {
  const strings = JSON.parse(readFileSync(new URL('../i18n/en.json', import.meta.url)))
  const asked = new Set()
  let source = ''
  for (const name of ['BarWidget', 'Panel', 'WeekView', 'SetupView', 'AiSetup', 'PanelContent']) source += readFileSync(new URL(`../${name}.qml`, import.meta.url), 'utf8')
  source += readFileSync(new URL('../PanelModel.js', import.meta.url), 'utf8')
  for (const id of ['codex', 'gemini', 'openrouter', 'custom']) asked.add('ai.terms.' + id)
  for (const [, key] of source.matchAll(/\b(?:tn?|count)\("([\w.]+\w)"/g)) asked.add(key)
  const used = new Set([...asked, ...[...source.matchAll(/"([a-z]+\.\w+)"/g)].map((m) => m[1])])
  for (const state of ['empty', 'working', 'ready', 'idle', 'problem']) { asked.add('icon.' + state); used.add('icon.' + state) }
  for (const v of ['public', 'private', 'internal', 'local', 'unknown']) { asked.add('visibility.' + v); used.add('visibility.' + v) }
  for (const s of ['none', 'local', 'public', 'private']) assert.ok(used.has('sent.' + s))
  assert.ok(asked.size > 30)
  assert.deepEqual([...asked].filter((k) => !(k in strings)), [])
  assert.deepEqual(Object.keys(strings).filter((k) => !used.has(k)), [])
})
})
