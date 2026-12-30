import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from './exec.mjs'
import { readKey } from './keys.mjs'
import { request } from './net.mjs'
import { redact } from './redact.mjs'

const CLAUDE = process.env.WEEKLOG_CLAUDE || 'claude'
const CODEX = process.env.WEEKLOG_CODEX || 'codex'
const text = { type: 'string' }
const list = (items) => ({ type: 'array', items })
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })

export const SCHEMAS = {
  rundown: object({ repos: list(object({ repo: text, summary: text, highlights: list(object({ title: text, detail: text, evidence: list(text) })) })) }),
  questions: object({ questions: list(text) }),
  article: object({ title: text, body: text, evidence: list(text) }),
  check: object({ reply: text }),
}

// setup: the service itself is not ready, so asking again will not help.
export class AiError extends Error {
  constructor(message, { setup = false } = {}) { super(message); this.setup = setup }
}

// The only way work reaches an AI. It goes to the service given and no other,
// and a failure is reported, never retried somewhere else.
export async function ask(kind, input, service, { timeout } = {}) {
  const prompt = await readFile(new URL(`./prompts/${kind}.md`, import.meta.url), 'utf8')
  const reply = await { claude: askClaude, codex: askCodex, api: askApi, ollama: askOllama }[service.kind]({
    kind, prompt, input: JSON.stringify(input, null, 1), service, timeout, model: kind === 'article' ? service.articleModel : service.model,
  })
  if (!matches(reply.output, SCHEMAS[kind])) throw new AiError(`${service.name} sent a reply in the wrong form`)
  return reply
}

// One request with no tools, no user settings and nothing saved, started in an
// empty folder. The input goes through stdin, where other users cannot see it.
async function askClaude({ kind, prompt, input, service, model, timeout = 300_000 }) {
  const cwd = await mkdtemp(join(tmpdir(), 'weeklog-'))
  try {
    // Started from inside another Claude session, it must not take itself for part of it.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CLAUDECODE' && (!name.startsWith('CLAUDE_CODE_') || name === 'CLAUDE_CODE_OAUTH_TOKEN')))
    const result = await run(CLAUDE, ['-p', '--safe-mode', '--tools=', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json',
      '--model', model, '--max-budget-usd', String(kind === 'article' ? service.budget.article : service.budget.rundown), '--system-prompt', prompt, '--json-schema', JSON.stringify(SCHEMAS[kind])],
    { input, timeout, env, cwd })
    if (result.failure?.endsWith('not found')) throw new AiError('Claude Code is not installed. Install it, or choose another AI in Setup', { setup: true })
    if (result.failure) throw new AiError(`Claude Code did not finish: ${result.failure}`)
    const reply = parse(result.stdout)
    if (!result.ok || !reply || reply.is_error) {
      const why = String(reply?.result ?? reply?.subtype ?? result.stderr ?? '')
      if (/not logged in|\/login/i.test(why)) throw new AiError('Claude Code is not signed in. Run claude in a terminal to sign in, or choose another AI in Setup', { setup: true })
      throw new AiError(`Claude Code reported a problem: ${tidy(why)}`)
    }
    return { output: reply.structured_output, cost: reply.total_cost_usd ?? 0 }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

// Codex always tells its models about a code runner or file edits. Three things
// keep those from doing anything: every feature it has is switched off, commands
// and edits could read only the system's programs and an empty folder, with no
// network, and nobody is there to approve more. If Codex does not know one of
// these settings it stops, and so does weeklog.
const FENCE = [
  'default_permissions="weeklog"',
  'permissions.weeklog.filesystem={":minimal"="read",":workspace_roots"={"."="read"}}',
  'permissions.weeklog.network.enabled=false',
  'approval_policy="never"',
  'skills.include_instructions=false',
  'project_doc_max_bytes=0',
  'analytics.enabled=false',
]

async function askCodex({ kind, prompt, input, service, model, timeout = 600_000 }) {
  const cwd = await mkdtemp(join(tmpdir(), 'weeklog-'))
  try {
    const off = (await codexFeatures()).flatMap((name) => ['--disable', name])
    const schema = join(cwd, 'schema.json')
    await writeFile(schema, JSON.stringify(SCHEMAS[kind]))
    // JSON writes a string the way TOML reads one.
    const settings = [...FENCE, `developer_instructions=${JSON.stringify(prompt)}`].flatMap((s) => ['-c', s])
    const result = await run(CODEX, ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--web-search', 'disabled', '--no-subagents',
      ...off, ...settings, '-C', cwd, '--output-schema', schema, ...(model ? ['-m', model] : []), '-'], { input, timeout, cwd })
    if (result.failure) throw new AiError(`Codex did not finish: ${result.failure}`)
    const events = result.stdout.split('\n').map(parse).filter(Boolean)
    const failed = events.findLast((e) => e.type === 'turn.failed' || e.type === 'error')
    if (!result.ok || (failed && !events.some((e) => e.type === 'turn.completed'))) {
      const why = String(failed?.error?.message ?? failed?.message ?? result.stderr.split('\n').findLast((line) => line.startsWith('Error')) ?? result.stderr)
      if (/not logged in|codex login|401 unauthorized/i.test(why)) throw new AiError('Codex is not signed in. Run codex login in a terminal, or choose another AI in Setup', { setup: true })
      if (/unexpected argument|unknown (?:configuration field|feature)/i.test(why)) throw new AiError(`This version of Codex does not accept the settings that keep its tools off, so nothing was sent: ${tidy(why)}`, { setup: true })
      throw new AiError(`Codex reported a problem: ${tidy(why)}`)
    }
    return { output: parse(events.findLast((e) => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text), cost: 0 }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

// Asked every time, so that a feature added by an update is switched off too.
async function codexFeatures() {
  const result = await run(CODEX, ['features', 'list'])
  if (result.failure?.endsWith('not found')) throw new AiError('Codex is not installed. Install it, or choose another AI in Setup', { setup: true })
  const names = result.stdout.split('\n').flatMap((line) => {
    const [, name, stage] = /^([\w.-]+)\s+(.+?)\s+(?:true|false)\s*$/.exec(line) ?? []
    return name && stage !== 'removed' ? [name] : []
  })
  if (!result.ok || !names.includes('shell_tool')) throw new AiError('Codex did not say which tools it has, so they could not be switched off and nothing was sent. Update Codex, or choose another AI in Setup', { setup: true })
  return names
}

const messages = (kind, prompt, input) => [
  { role: 'system', content: `${prompt}\nReply with JSON only, in this form:\n${JSON.stringify(SCHEMAS[kind])}` },
  { role: 'user', content: input },
]

async function askApi({ kind, prompt, input, service, model, timeout = 600_000 }) {
  const key = await ready(service, model)
  const { json } = await call(service, key, '/chat/completions', { method: 'POST', timeout, body: {
    model, messages: messages(kind, prompt, input), response_format: { type: 'json_schema', json_schema: { name: kind, strict: true, schema: SCHEMAS[kind] } }, stream: false, ...service.extra,
  } })
  const choice = json?.choices?.[0]
  if (choice?.finish_reason === 'length') throw new AiError(`${service.name} ran out of room before the end of its reply`)
  if (choice?.message?.refusal) throw new AiError(`${service.name} declined: ${tidy(choice.message.refusal, key)}`)
  return { output: parse(choice?.message?.content), cost: 0 }
}

async function askOllama({ kind, prompt, input, service, model, timeout = 1_800_000 }) {
  await ready(service, model)
  // A name can stand for a model on Ollama's servers, so this is asked every time.
  const known = (await ollamaModels(service)).find((m) => m.name === model || m.name === `${model}:latest`)
  if (!known) throw new AiError(`Ollama has no model called ${model} on this computer. Choose another in Setup`, { setup: true })
  if (known.remote) throw new AiError(`${model} runs on Ollama's servers, not on this computer. Choose another model in Setup`, { setup: true })
  // Ollama drops the start of what does not fit without saying so.
  const context = Math.min(service.context, known.context || Infinity)
  const content = messages(kind, prompt, input)
  if (context < service.context && content.reduce((n, m) => n + m.content.length, 0) / 3 > context - 2000) {
    throw new AiError(`${model} reads at most ${context} tokens, too few for this. Choose a larger model, or send less with: weeklog ai set --context ${context}`, { setup: true })
  }
  const { json } = await call(service, null, '/api/chat', { method: 'POST', timeout, body: { model: known.name, messages: content, format: SCHEMAS[kind], stream: false, options: { num_ctx: context } } })
  if (json?.done_reason === 'length' || (json?.prompt_eval_count ?? 0) + (json?.eval_count ?? 0) >= context) throw new AiError('The work and the reply did not fit in the model\'s memory. Raise it with: weeklog ai set --context 32768')
  return { output: parse(json?.message?.content), cost: 0 }
}

// The names to choose from.
export async function models(service) {
  if (service.kind === 'claude') return ['haiku', 'sonnet', 'opus']
  if (service.kind === 'codex') {
    // Without the list, Codex's own default still works.
    const list = parse((await run(CODEX, ['debug', 'models'])).stdout)?.models
    return (Array.isArray(list) ? list : []).filter((m) => m?.visibility === 'list' && typeof m.slug === 'string').map((m) => m.slug)
  }
  if (service.kind === 'ollama') return (await ollamaModels(service)).filter((m) => !m.remote).map((m) => m.name)
  const { json } = await call(service, await ready(service, true), '/models')
  return (Array.isArray(json?.data) ? json.data : []).map((m) => String(m?.id ?? '').replace(/^models\//, '')).filter(Boolean).sort()
}

async function ollamaModels(service) {
  const { json } = await call(service, null, '/api/tags')
  return (json?.models ?? []).map((m) => ({ name: String(m.name ?? m.model), context: Number(m.details?.context_length) || null, remote: Boolean(m.remote_host || m.remote_model) || /[:-]cloud$/.test(m.name ?? m.model) }))
}

async function ready(service, model) {
  if (!service.url) throw new AiError('The address of the AI service is missing. Add it in Setup', { setup: true })
  let key = null
  if (service.kind === 'api') {
    try { key = await readKey(service) } catch (error) { if (service.needsKey) throw new AiError(error.message, { setup: true }) }
  }
  if (service.needsKey && !key) throw new AiError(`There is no API key for ${service.name}. Add one in Setup`, { setup: true })
  if (!model) throw new AiError(`No model is chosen for ${service.name}. Choose one in Setup`, { setup: true })
  return key
}

async function call(service, key, path, options = {}) {
  let reply
  try {
    reply = await request(service.url + path, { ...options, headers: key ? { authorization: `Bearer ${key}` } : {} })
  } catch (error) {
    if (error.code === 'ECONNREFUSED') throw new AiError(`${service.name} is not running at ${service.host}`, { setup: true })
    throw new AiError(`${service.name} could not be reached: ${tidy(error.message, key)}`)
  }
  const { status, json } = reply
  if (status >= 200 && status < 300 && json) return reply
  const problem = [json].flat()[0]?.error
  const why = tidy(problem?.message ?? problem ?? '', key)
  if (status >= 300 && status < 400) throw new AiError(`${service.name} pointed to another address, which weeklog does not follow`, { setup: true })
  if (status === 401 || status === 403) throw new AiError(`${service.name} did not accept the API key: ${why}`, { setup: true })
  if (status === 404) throw new AiError(`${service.name} did not find that model or address: ${why}`, { setup: true })
  throw new AiError(status >= 200 && status < 300 ? `${service.name} sent a reply that could not be read` : `${service.name} reported a problem (${status}): ${why}`)
}

// Messages from a service are shown and saved, and some repeat the key.
function tidy(message, key) {
  let out = typeof message === 'string' ? message : JSON.stringify(message)
  if (key) out = out.replaceAll(key, '[key]')
  return redact(out).replace(/\s+/g, ' ').trim().slice(0, 300) || 'no details'
}

function parse(content) {
  try { return JSON.parse(String(content).trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')) } catch { return null }
}

function matches(value, schema) {
  if (schema.type === 'string') return typeof value === 'string'
  if (schema.type === 'array') return Array.isArray(value) && value.every((v) => matches(v, schema.items))
  return value !== null && typeof value === 'object' && Object.entries(schema.properties).every(([k, s]) => matches(value[k], s))
}
