import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from './exec.mjs'

const CLAUDE = process.env.WEEKLOG_CLAUDE || 'claude'
const text = { type: 'string' }
const list = (items) => ({ type: 'array', items })
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })

export const SCHEMAS = {
  rundown: object({ repos: list(object({ repo: text, summary: text, highlights: list(object({ title: text, detail: text, evidence: list(text) })) })) }),
  questions: object({ questions: list(text) }),
  article: object({ title: text, body: text, evidence: list(text) }),
}

export class AiError extends Error {}

// One request with no tools, no user settings and nothing saved, started in an
// empty folder. The input goes through stdin, where other users cannot see it.
export async function ask(kind, input, { model, budget }) {
  const prompt = await readFile(new URL(`./prompts/${kind}.md`, import.meta.url), 'utf8')
  const cwd = await mkdtemp(join(tmpdir(), 'weeklog-'))
  try {
    // Started from inside another Claude session, it must not take itself for part of it.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CLAUDECODE' && (!name.startsWith('CLAUDE_CODE_') || name === 'CLAUDE_CODE_OAUTH_TOKEN')))
    const result = await run(CLAUDE, ['-p', '--safe-mode', '--tools=', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json',
      '--model', model, '--max-budget-usd', String(budget), '--system-prompt', prompt, '--json-schema', JSON.stringify(SCHEMAS[kind])],
    { input: JSON.stringify(input, null, 1), timeout: 300_000, env, cwd })
    let reply = null
    try { reply = JSON.parse(result.stdout) } catch {}
    if (result.failure) throw new AiError(`Claude did not finish: ${result.failure}`)
    if (!result.ok || !reply || reply.is_error) throw new AiError(`Claude reported a problem: ${String(reply?.result ?? reply?.subtype ?? result.stderr ?? '').slice(0, 300) || 'no details'}`)
    if (!matches(reply.structured_output, SCHEMAS[kind])) throw new AiError('Claude sent a reply in the wrong form')
    return { output: reply.structured_output, cost: reply.total_cost_usd ?? 0 }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

function matches(value, schema) {
  if (schema.type === 'string') return typeof value === 'string'
  if (schema.type === 'array') return Array.isArray(value) && value.every((v) => matches(v, schema.items))
  return value !== null && typeof value === 'object' && Object.entries(schema.properties).every(([k, s]) => matches(value[k], s))
}
