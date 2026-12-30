import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkAddress, request } from '../helper/net.mjs'
import { articleInput, rundownInputs } from '../helper/requests.mjs'
import { SERVICES, serviceFor } from '../helper/services.mjs'
import { fixture, publicRepo } from './fixture.mjs'

const KEY = 'test-key-0123456789'
const LINE = ['run', '--week', '2026-03-03']

// Stands in for both kinds of service and records all it is sent.
async function server(t, { models = [{ name: 'small:latest' }], answer, status = 200, headers = {} } = {}) {
  const seen = []
  const http = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const json = body ? JSON.parse(body) : null
    seen.push({ url: req.url, auth: req.headers.authorization, headers: req.headers, json, body })
    const send = (value, code = 200) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(value)) }
    if (req.url.endsWith('/tags')) return send({ models })
    if (req.url.endsWith('/models')) return send({ data: [{ id: 'b' }, { id: 'models/a' }] })
    if (status !== 200) return send({ error: { message: `Incorrect key ${KEY} given` } }, status)
    const kind = json.response_format?.json_schema.name ?? (json.format.properties.body ? 'article' : json.format.properties.questions ? 'questions' : json.format.properties.reply ? 'check' : 'rundown')
    const input = JSON.parse(json.messages[1].content)
    const content = JSON.stringify(answer ?? {
      rundown: { repos: (input.repos ?? []).map((r) => ({ repo: r.repo, summary: 'Did things.', highlights: [{ title: 'Real', detail: 'Yes.', evidence: [r.items[0].id] }] })) },
      questions: { questions: ['Why?'] }, article: { title: 'A post', body: 'Hello world.', evidence: [] }, check: { reply: 'ready' },
    }[kind])
    send({ choices: [{ finish_reason: 'stop', message: { content } }], message: { content }, done_reason: 'stop', prompt_eval_count: 10, eval_count: 10 })
  })
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve))
  t.after(() => { http.closeAllConnections(); http.close() })
  return { seen, url: `http://127.0.0.1:${http.address().port}`, work: () => seen.filter((r) => r.json) }
}

async function week(t, ai) {
  const fx = fixture(t, { ai, repos: [publicRepo('me/open')] })
  fx.repo('open', 'me/open')
  fx.commit('open', 'PUSHEDMARK feature', { files: { 'a.js': 'PUSHEDDIFF\n' } })
  fx.push('open')
  fx.commit('open', 'UNPUSHEDMARK idea', { date: '2026-03-03T13:00:00-06:00' })
  fx.repo('hidden')
  fx.commit('hidden', 'PRIVATEMARK thing')
  return fx
}
const custom = (url, more = {}) => ({ use: 'custom', services: { custom: { url, model: 'm', ...more } } })
const PRIVATE = /PRIVATEMARK|UNPUSHEDMARK|hidden/

describe('ai services', { concurrency: 4 }, () => {
test('until an AI is chosen nothing is sent, and the week is still listed', async (t) => {
  const fx = await week(t, { use: null })
  const { code, out, err } = await fx.run(LINE)
  assert.equal(code, 0, err)
  assert.match(out, /PRIVATEMARK/)
  assert.match(err, /No AI is chosen/)
  assert.equal(fx.requests().length, 0)
  assert.equal(fx.json('status.json').state, 'rundown')
  const view = JSON.parse((await fx.run(['show', '--json'])).out)
  assert.deepEqual([view.ai, view.canDraft, view.errors], [null, false, []])
  const draft = await fx.run(['draft', '--no-answers'])
  assert.equal(draft.code, 1)
  assert.match(draft.err, /No AI is chosen/)
  assert.equal(fx.requests().length, 0)
})

test('a new service gets public work only, until private work is allowed for it', async (t) => {
  const s = await server(t)
  const fx = await week(t, custom(s.url))
  const { code, out, err } = await fx.run(LINE)
  assert.equal(code, 0, err)
  assert.equal((await fx.run(['draft', '--no-answers'])).code, 0)
  assert.deepEqual(s.work().map((r) => r.json.response_format.json_schema.name), ['rundown', 'questions', 'article'])
  for (const { body } of s.work()) { assert.match(body, /PUSHEDDIFF/); assert.doesNotMatch(body, PRIVATE) }
  assert.match(out, /Not summarised: work that is not public is not sent to Another service/)
  assert.match(out, /PRIVATEMARK/) // still listed for the user

  assert.equal((await fx.run(['ai', 'private', 'on'])).code, 0)
  s.seen.length = 0
  await fx.run(LINE)
  await fx.run(['draft', '--no-answers'])
  assert.match(s.work()[0].body, /PRIVATEMARK[\s\S]*UNPUSHEDMARK|UNPUSHEDMARK[\s\S]*PRIVATEMARK/)
  for (const { body } of s.work().slice(1)) assert.doesNotMatch(body, PRIVATE)
})

test('a repo switched on for articles still needs private work to be allowed for the service', async (t) => {
  const s = await server(t)
  const fx = await week(t, custom(s.url))
  await fx.run(['repo', 'hidden', '--article', 'on'])
  await fx.run(LINE)
  await fx.run(['draft', '--no-answers'])
  for (const { body } of s.work()) assert.doesNotMatch(body, PRIVATE)
})

test('leave given to one service does not carry over to another, or to another address', async (t) => {
  const [one, two] = [await server(t), await server(t)]
  const fx = await week(t, { use: 'claude', services: { claude: { private: true }, custom: { url: one.url, model: 'm', private: true } } })
  assert.equal((await fx.run(['ai', 'use', 'openai'])).code, 0)
  let state = JSON.parse((await fx.run(['ai', '--json'])).out)
  assert.equal(state.services.find((s) => s.id === 'openai').private, false)
  await fx.run(['ai', 'use', 'custom'])
  await fx.run(['ai', 'key'], { input: KEY })
  await fx.run(['ai', 'set', '--url', two.url])
  await fx.run(['ai', 'set', '--model', 'm'])
  state = JSON.parse((await fx.run(['ai', '--json'])).out).services.find((s) => s.id === 'custom')
  assert.deepEqual([state.private, state.hasKey], [false, false])
  await fx.run(LINE)
  assert.equal(two.work().length, 2)
  for (const r of two.work()) { assert.equal(r.auth, undefined); assert.doesNotMatch(r.body, PRIVATE) }
  assert.equal(one.seen.length, 0)
})

test('no tools are offered, and a failure goes to no other service', async (t) => {
  const s = await server(t)
  const fx = await week(t, custom(s.url))
  await fx.run(LINE)
  for (const { json } of s.work()) assert.deepEqual(Object.keys(json).sort(), ['messages', 'model', 'response_format', 'stream'])
  const down = await week(t, { use: 'custom', services: { claude: { private: true }, custom: { url: 'http://127.0.0.1:9', model: 'm' } } })
  const { code, out } = await down.run(LINE)
  assert.equal(code, 1)
  assert.match(out, /not running/)
  assert.equal(out.match(/not running/g).length, 1)
  assert.equal(down.requests().length, 0)
})

test('a key stays in the keyring: not in files, arguments, output or error messages', async (t) => {
  const s = await server(t, { status: 401 })
  const fx = await week(t, custom(s.url))
  const saved = await fx.run(['ai', 'key', '--json'], { input: `${KEY}\n` })
  assert.equal(saved.code, 0, saved.err)
  const { code, out, err } = await fx.run(LINE)
  assert.equal(code, 1)
  assert.equal(s.work()[0].auth, `Bearer ${KEY}`)
  assert.equal(s.work().length, 1) // the service is not ready, so it is asked once
  assert.match(out, /did not accept the API key: Incorrect key \\\[key\\\] given/)
  const files = ['data/config.json', 'data/status.json', 'data/weeks/2026-03-06/rundown.json', 'data/weeks/2026-03-06/rundown.md', 'secret-tool.log'].map((f) => readFileSync(join(fx.root, f), 'utf8'))
  for (const text of [saved.out, saved.err, out, err, ...files]) assert.doesNotMatch(text, new RegExp(KEY))
  assert.equal((await fx.run(['ai', 'key', '--remove'])).code, 0)
  assert.equal(readFileSync(join(fx.root, 'keyring.json'), 'utf8'), '{}')
})

test('a locked keyring is reported, and the setup can still be read', async (t) => {
  const fx = await week(t, { use: 'openai', services: { openai: { model: 'm' } } })
  const env = { FAKE_LOCKED: '1' }
  assert.match((await fx.run(LINE, { env })).out, /keyring could not be read/)
  const state = JSON.parse((await fx.run(['ai', '--json'], { env })).out).services.find((s) => s.id === 'openai')
  assert.match(state.keyProblem, /keyring/)
})

test('redirects are not followed', async (t) => {
  const target = await server(t)
  const s = await server(t, { status: 307, headers: { location: target.url } })
  const fx = await week(t, custom(s.url))
  assert.match((await fx.run(LINE)).out, /does not follow/)
  assert.equal(target.seen.length, 0)
})

test('Ollama gets private work, but only for models on this computer', async (t) => {
  const s = await server(t, { models: [{ name: 'small:latest' }, { name: 'big:cloud' }, { name: 'alias:latest', remote_host: 'https://ollama.com:443' }] })
  const at = (model) => ({ use: 'ollama', services: { ollama: { url: s.url, model } } })
  const fx = await week(t, at('small'))
  const { code, out, err } = await fx.run(LINE)
  assert.equal(code, 0, err + out)
  assert.match(s.work()[0].body, PRIVATE)
  assert.equal(s.work()[0].json.options.num_ctx, 16384)
  assert.deepEqual(JSON.parse((await fx.run(['ai', 'models', '--json'])).out), ['small:latest'])
  for (const model of ['big:cloud', 'alias', 'absent']) {
    s.seen.length = 0
    const other = await week(t, at(model))
    const result = await other.run(LINE)
    assert.equal(result.code, 1)
    assert.match(result.out, /not on this computer|no model called/)
    assert.equal(s.work().length, 0)
  }
  s.seen.length = 0
  const tight = await server(t, { models: [{ name: 'small:latest', details: { context_length: 8192 } }] })
  const long = await week(t, { use: 'ollama', services: { ollama: { url: tight.url, model: 'small' } } })
  for (let i = 0; i < 8; i++) long.commit('hidden', `more ${i}\n\n${'some words '.repeat(400)}`, { date: `2026-03-03T14:0${i}:00-06:00` })
  assert.match((await long.run(LINE)).out, /reads at most 8192 tokens/)
  assert.equal(tight.work().length, 0)
  await long.run(['ai', 'set', '--context', '8192'])
  assert.equal((await long.run(LINE)).code, 0)
  assert.equal(tight.work()[0].json.options.num_ctx, 8192)
  const away = await week(t, { use: 'ollama', services: { ollama: { url: 'https://example.test', model: 'small' } } })
  assert.match((await away.run(LINE)).err, /must run on this computer/)
})

test('addresses must be encrypted or on this computer', async () => {
  for (const url of ['https://ai.example.test/v1/', 'http://127.0.0.1:1234/v1', 'http://localhost:8080', 'http://[::1]:80']) assert.ok(checkAddress(url))
  for (const url of ['http://ai.example.test', 'http://192.168.1.5:1234', 'http://localhost.example.test', 'http://127.0.0.1.example.test', 'https://u:p@example.test', 'https://example.test/?key=x', 'file:///etc/passwd', 'x']) assert.throws(() => checkAddress(url), url)
  await assert.rejects(request('http://example.test/'), /https/)
})

test('the fixed services are encrypted, and OpenRouter may not pass work to anyone who keeps it', () => {
  const config = { ai: {}, models: {}, budget: {} }
  for (const id of Object.keys(SERVICES)) {
    const s = serviceFor(config, id)
    assert.equal(s.private, id === 'ollama')
    if (id !== 'ollama' && s.url) assert.match(s.url, /^https:/)
  }
  assert.deepEqual(SERVICES.openrouter.extra.provider, { data_collection: 'deny', zdr: true, require_parameters: true })
  assert.equal(SERVICES.openai.extra.store, false)
  assert.throws(() => serviceFor(config, 'copilot'), /No AI service/)
})

test('a small model gets less detail, never less than the titles', () => {
  const item = (n) => ({ id: `C${n}`, type: 'commit', date: '2026-03-03', title: `Title ${n}`, body: 'b'.repeat(500), diff: 'd'.repeat(3000), files: [{ path: 'x.js', add: 1, del: 0 }], public: true, article: true })
  const evidence = { week: { start: '2026-02-27', end: '2026-03-06' }, repos: [{ name: 'r', items: Array.from({ length: 12 }, (_, i) => item(i)) }] }
  const service = { limit: 8000 }
  for (const input of [rundownInputs(evidence, service)[0], articleInput(evidence, service)]) {
    assert.ok(JSON.stringify(input, null, 1).length < 9000)
    assert.equal(input.repos[0].items.length, 12)
    assert.equal(input.repos[0].items[11].title, 'Title 11')
  }
  assert.throws(() => articleInput(evidence, { limit: 200 }), /too long for the chosen model/)
  assert.equal(evidence.repos[0].items[0].diff.length, 3000)
})

test('replies cut short or in the wrong form are not used', async (t) => {
  const s = await server(t, { answer: { nonsense: 1 } })
  const fx = await week(t, custom(s.url))
  const { code, out } = await fx.run(LINE)
  assert.equal(code, 1)
  assert.match(out, /wrong form/)
})

test('Codex runs with every feature off and its tools fenced in', async (t) => {
  const fx = await week(t, { use: 'codex', services: {} })
  const { code, out, err } = await fx.run(LINE)
  assert.equal(code, 0, err + out)
  assert.equal((await fx.run(['ai', 'set', '--article-model', 'gpt-b'])).code, 0)
  assert.equal((await fx.run(['draft', '--no-answers'])).code, 0)
  const sent = fx.requests()
  assert.deepEqual(sent.map((r) => r.kind), ['rundown', 'questions', 'article'])
  for (const { args, input, cwd } of sent) {
    assert.match(input, /PUSHEDDIFF/)
    assert.doesNotMatch(input, PRIVATE)
    assert.doesNotMatch(args.join(' '), /PUSHED/)
    const values = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []))
    assert.deepEqual(values('--disable'), ['shell_tool', 'brand_new', 'off_already']) // not the removed one
    for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-subagents']) assert.ok(args.includes(flag), flag)
    for (const flag of args) assert.doesNotMatch(flag, /^(-s|--sandbox|--dangerously.*|--trust|--add-dir)$/) // these would replace the fence
    const settings = values('-c')
    for (const s of ['default_permissions="weeklog"', 'permissions.weeklog.filesystem={":minimal"="read",":workspace_roots"={"."="read"}}', 'permissions.weeklog.network.enabled=false', 'approval_policy="never"']) assert.ok(settings.includes(s), s)
    assert.equal(values('-C')[0], cwd)
    assert.deepEqual(values('--web-search'), ['disabled'])
  }
  assert.deepEqual(sent.map((r) => r.args.includes('-m')), [false, false, true])
  assert.deepEqual(JSON.parse((await fx.run(['ai', 'models', '--json'])).out), ['gpt-a', 'gpt-b'])
  assert.match((await fx.run(['ai'])).out, /Codex's default for the rundown, gpt-b for articles/)
  assert.equal((await fx.run(['ai', 'check'])).code, 0)
})

test('Codex gets nothing if its tools cannot be switched off, and says when it is not ready', async (t) => {
  const fx = await week(t, { use: 'codex', services: {} })
  for (const [env, message] of [[{ FAKE_CODEX: 'nolist' }, /could not be switched off and nothing was sent/], [{ FAKE_CODEX: 'old' }, /does not accept the settings/], [{ FAKE_CODEX: 'signedout' }, /Run codex login/], [{ FAKE_CODEX: 'limit' }, /Codex reported a problem: usage limit reached/], [{ WEEKLOG_CODEX: '/nonexistent/codex' }, /Codex is not installed/]]) {
    const { code, out } = await fx.run(LINE, { env })
    assert.equal(code, 1)
    assert.match(out, message)
    assert.equal(fx.requests().length, 0)
  }
})

test('models can be listed and the connection tested without sending any work', async (t) => {
  const s = await server(t)
  const fx = await week(t, custom(s.url))
  assert.equal((await fx.run(['ai', 'models'])).out, 'a\nb\n')
  assert.equal((await fx.run(['ai', 'check'])).code, 0)
  for (const { body } of s.seen) assert.doesNotMatch(body, /MARK/)
})

test('bad settings are refused', async (t) => {
  const fx = await week(t, { use: 'openai', services: {} })
  for (const args of [['use', 'copilot'], ['use'], ['set', '--url', 'https://x.test'], ['set'], ['set', '--model=--help'], ['set', '--context', '10'], ['private', 'maybe'], ['nonsense']]) {
    assert.equal((await fx.run(['ai', ...args])).code, 1, args.join(' '))
  }
  assert.equal((await fx.run(['ai', 'key'], { input: 'two words here' })).code, 1)
})
})
