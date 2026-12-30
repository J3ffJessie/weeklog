const { appendFileSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const args = process.argv.slice(2)
const mode = process.env.FAKE_CODEX
const line = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const fail = (text) => { process.stderr.write(`WARNING: something else\nError: ${text}\n`); process.exit(1) }
if (args[0] === 'features') {
  if (mode !== 'nolist') process.stdout.write('shell_tool     stable             true\nbrand_new      under development  true\noff_already    stable             false\nlong_gone      removed            true\n')
} else if (args[0] === 'debug') {
  line({ models: [{ slug: 'gpt-a', visibility: 'list' }, { slug: 'secret', visibility: 'hide' }, { slug: 'gpt-b', visibility: 'list' }] })
} else {
  if (mode === 'old') fail('unknown configuration field `default_permissions` for -c/--config.')
  if (mode === 'signedout') fail('Not logged in. Run `codex login` or set CODEX_API_KEY.')
  if (mode === 'limit') { line({ type: 'turn.failed', error: { message: 'usage limit reached' } }); process.exit(1) }
  const { properties } = JSON.parse(readFileSync(args[args.indexOf('--output-schema') + 1], 'utf8'))
  const kind = properties.body ? 'article' : properties.questions ? 'questions' : properties.reply ? 'check' : 'rundown'
  const input = readFileSync(0, 'utf8')
  appendFileSync(join(process.env.FAKE_ROOT, 'requests'), JSON.stringify({ kind, input, args, cwd: process.cwd() }) + '\n')
  const reply = {
    rundown: { repos: (JSON.parse(input).repos ?? []).map((r) => ({ repo: r.repo, summary: 'Did things.', highlights: [{ title: 'Real', detail: 'Yes.', evidence: [r.items[0].id] }] })) },
    questions: { questions: ['Why?'] }, article: { title: 'A post', body: 'Hello world.', evidence: [] }, check: { reply: 'ready' },
  }[kind]
  line({ type: 'item.completed', item: { type: 'error', message: 'a warning', severity: 'warning' } })
  line({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } })
  line({ type: 'turn.completed', usage: {} })
}
