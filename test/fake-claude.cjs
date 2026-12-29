const { appendFileSync, existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const args = process.argv.slice(2)
const schema = JSON.parse(args[args.indexOf('--json-schema') + 1])
const kind = schema.properties.body ? 'article' : schema.properties.questions ? 'questions' : 'rundown'
const input = readFileSync(0, 'utf8')
appendFileSync(join(process.env.FAKE_ROOT, 'requests'), JSON.stringify({ kind, input, args }) + '\n')
const path = join(process.env.FAKE_ROOT, 'reply.json')
const custom = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8'))[kind] : undefined
if (custom === 'limit') { process.stdout.write(JSON.stringify({ is_error: true, result: 'usage limit reached' })); process.exit(1) }
const first = /"id": "(\w+)"/.exec(input)?.[1]
const structured_output = custom ?? {
  rundown: { repos: (JSON.parse(input).repos ?? []).map((r) => ({ repo: r.repo, summary: 'Did things.', highlights: [
    { title: 'Real', detail: 'Yes.', evidence: [r.items?.[0].id] }, { title: 'Invented', detail: 'No.', evidence: ['C999'] }] })) },
  questions: { questions: ['Why one?', 'Why two?'] },
  article: { title: 'A post', body: 'Hello world.', evidence: [first] },
}[kind]
process.stdout.write(JSON.stringify({ is_error: false, structured_output, total_cost_usd: 0.01 }))
