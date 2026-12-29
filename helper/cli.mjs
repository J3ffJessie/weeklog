import { parseArgs } from 'node:util'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { join } from 'node:path'
import { collect, settingFor, surveyRepos } from './evidence.mjs'
import { articleInput, rundownInputs } from './requests.mjs'
import { writeArticle, writeRundown } from './write.mjs'
import { articleMarkdown, rundownMarkdown, totalsLine } from './render.mjs'
import { notify } from './notify.mjs'
import { viewer } from './github.mjs'
import * as schedule from './schedule.mjs'
import * as store from './store.mjs'
import { start } from './jobs.mjs'
import { panelView, withdraw } from './view.mjs'
import { run as runProgram } from './exec.mjs'
import { lastDays, lastWeek, parseDate, weekOf } from './week.mjs'

const HELP = `weeklog: a weekly rundown of what you built, and a first draft of an article

  weeklog repos [--json]             list local repos and what may feed the article
  weeklog repo <name> [--article on|off|default] [--diffs on|off] [--ignore on|off]
  weeklog run [--last | --week DATE | --days N] [--dry-run]
                                     collect and write the rundown (default: this week so far)
                                     --dry-run prints what would be sent, and sends nothing to Claude
  weeklog schedule on|off|status     write the finished week's rundown every week (Friday 16:00)
  weeklog show [--week ID] [--json]  the newest rundown, or one by its folder name
  weeklog draft [--week ID] [--answers FILE|- | --no-answers]
                                     answer the questions, then write the article
`
const say = (text) => process.stderr.write(text + '\n')
const clean = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
const print = (text) => process.stdout.write(clean(text).replace(/\n?$/, '\n'))

const OPTIONS = {
  repos: { json: { type: 'boolean' } },
  start: { week: { type: 'string' }, days: { type: 'string' }, last: { type: 'boolean' } },
  answers: { week: { type: 'string' } },
  copy: { week: { type: 'string' } },
  seen: {},
  settle: {},
  repo: { exact: { type: 'boolean' }, article: { type: 'string' }, diffs: { type: 'string' }, ignore: { type: 'string' } },
  run: { last: { type: 'boolean' }, week: { type: 'string' }, days: { type: 'string' }, 'dry-run': { type: 'boolean' }, scheduled: { type: 'boolean' } },
  schedule: { json: { type: 'boolean' } },
  show: { week: { type: 'string' }, json: { type: 'boolean' } },
  draft: { week: { type: 'string' }, answers: { type: 'string' }, 'no-answers': { type: 'boolean' }, 'saved-answers': { type: 'boolean' } },
}

async function savedWeek(id) {
  if (id && !/^[\w-]+$/.test(id)) throw new Error(`Not a week: ${id}`)
  const chosen = id ?? await store.latestWeek()
  const evidence = chosen && await store.loadJson(chosen, 'evidence.json')
  if (!evidence) throw new Error(id ? `No rundown saved for ${id}` : 'No rundown yet. Start with: weeklog run')
  return { id: chosen, evidence, rundown: await store.loadJson(chosen, 'rundown.json') }
}

const commands = {
  async repos(options) {
    const config = await store.loadConfig()
    const warnings = []
    const { repos } = await surveyRepos(config, warnings)
    const rows = repos.map((r) => {
      const setting = settingFor(config, aliasesOf(r))
      const article = setting.ignore ? 'ignored' : setting.article === null ? (r.publicRemotes.length ? 'pushed work' : 'no') : setting.article ? 'yes, all' : 'no (set by you)'
      return { name: r.name, path: r.path, visibility: r.visibility, article, ...rowFor(setting, r.publicRemotes.length > 0) }
    })
    // Repos with no local copy are known from the newest rundown.
    const latest = await store.latestWeek()
    const aliases = new Set(repos.flatMap(aliasesOf).map((a) => a.toLowerCase()))
    for (const r of (latest && (await store.loadJson(latest, 'evidence.json')).repos) || []) {
      if ((r.aliases ?? [r.name]).some((a) => aliases.has(a.toLowerCase()))) continue
      const setting = settingFor(config, r.aliases ?? [r.name])
      const open = r.visibility === 'public'
      rows.push({ name: r.name, path: null, visibility: r.visibility, article: setting.article === null ? (open ? 'pushed work' : 'no') : setting.article ? 'yes, all' : 'no (set by you)', ...rowFor(setting, open) })
    }
    if (options.json) return print(JSON.stringify({ repos: rows, warnings }, null, 2))
    const width = Math.max(4, ...rows.map((r) => r.name.length))
    print(`${'REPO'.padEnd(width)}  VISIBILITY  FEEDS THE ARTICLE\n` + rows.map((r) => `${r.name.padEnd(width)}  ${r.visibility.padEnd(10)}  ${r.article}`).join('\n'))
    warnings.forEach((w) => say(`Warning: ${w}`))
  },

  async repo(options, [name]) {
    if (!name) throw new Error('Which repo? See: weeklog repos')
    const change = {}
    for (const key of ['article', 'diffs', 'ignore']) {
      if (options[key] === undefined) continue
      // Saved as nothing, which leaves the usual rule: work pushed to a public repo.
      if (key === 'article' && options[key] === 'default') { change[key] = undefined; continue }
      if (!['on', 'off'].includes(options[key])) throw new Error(`--${key} takes on or off${key === 'article' ? ', or default' : ''}`)
      change[key] = options[key] === 'on'
    }
    if (!Object.keys(change).length) throw new Error('Nothing to change: give --article, --diffs or --ignore')
    if (options.exact) return store.setRepo(name, change) // from the panel, which has the list already
    const config = await store.loadConfig()
    const { repos } = await surveyRepos(config, [])
    const found = repos.filter((r) => aliasesOf(r).some((a) => a.toLowerCase() === name.toLowerCase()))
    if (found.length > 1) throw new Error(`Several repos match. Use a full name: ${found.map((r) => r.name).join(', ')}`)
    if (!found.length && !/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error(`No local repo called ${name}. For one that is only on GitHub, give owner/name`)
    const key = found[0]?.name ?? name
    await store.setRepo(key, change)
    print(`${key}: ${Object.entries(change).map(([k, v]) => `${k} ${v === undefined ? 'default' : v ? 'on' : 'off'}`).join(', ')}`)
  },

  async run(options) {
    if ([options.last, options.week, options.days].filter(Boolean).length > 1) throw new Error('Use only one of --last, --week and --days')
    const config = await store.loadConfig()
    const now = new Date()
    const days = options.days === undefined ? null : Number(options.days)
    if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 31)) throw new Error('--days takes a number from 1 to 31')
    const week = days ? lastDays(now, days) : options.week ? weekOf(parseDate(options.week), config.week) : options.last ? lastWeek(now, config.week) : weekOf(now, config.week)

    if (options['dry-run']) {
      const evidence = await collect(config, week)
      evidence.warnings.forEach((w) => say(`Warning: ${w}`))
      return print(JSON.stringify({ week: evidence.week, totals: evidence.totals, rundownRequests: rundownInputs(evidence), articleRequest: articleInput(evidence) }, null, 2))
    }
    if (options.scheduled) {
      const done = await store.loadJson(week.id, 'rundown.json')
      const saved = done && !done.errors.length && await store.loadJson(week.id, 'evidence.json')
      if (saved && !saved.partial && Date.parse(saved.savedAt) >= week.end.getTime()) return say('This week was collected already.')
      await waitForGithub()
    }
    await store.withLock(async () => {
      const step = async (text) => { say(text + '...'); await store.saveStatus({ state: 'working', task: 'run', week: week.id, step: text }) }
      try {
        await step('Collecting')
        const evidence = await collect(config, week)
        evidence.savedAt = new Date().toISOString()
        await store.saveJson(week.id, 'evidence.json', evidence)
        const rundown = await writeRundown(evidence, config, { step })
        await store.saveJson(week.id, 'rundown.json', rundown)
        const markdown = rundownMarkdown(evidence, rundown)
        await store.write(join(store.weekDir(week.id), 'rundown.md'), markdown)
        const failed = rundown.errors.length > 0
        await store.saveStatus({ state: failed ? 'problem' : 'rundown', task: 'run', week: week.id, partial: evidence.partial, error: rundown.errors[0] })
        print(markdown)
        say(`Saved in ${store.weekDir(week.id)}`)
        if (rundown.dropped) say(`${rundown.dropped} highlights without valid evidence were left out.`)
        if (articleInput(evidence)) say(`Next: weeklog draft --week ${week.id}`)
        else if (evidence.repos.length) say('Nothing from this week may feed an article. See: weeklog repos')
        if (options.scheduled && evidence.repos.length) {
          await notify(failed ? 'Your week could not be summarised' : 'Your week is ready to read', totalsLine(evidence.totals))
        }
        if (failed) { say('Some parts could not be written. The collected evidence is saved; run again to retry.'); process.exitCode = 1 }
      } catch (error) {
        await store.saveStatus({ state: 'problem', task: 'run', week: week.id, error: error.message })
        if (options.scheduled) await notify('Your week could not be collected', 'Open weeklog to see why and try again')
        throw error
      }
    })
  },

  async show(options) {
    if (options.json) {
      if (options.week) await savedWeek(options.week)
      return print(JSON.stringify(await panelView(options.week), null, 2))
    }
    const { id, evidence, rundown } = await savedWeek(options.week)
    const drafts = await store.drafts(id)
    print(rundownMarkdown(evidence, rundown ?? { repos: [], errors: ['The rundown was not finished'], questions: [] }))
    drafts.forEach((path) => say(`Draft: ${path}`))
  },

  async schedule(options, [action = 'status']) {
    const { week } = await store.loadConfig()
    if (action === 'on') await schedule.on(week)
    else if (action === 'off') await schedule.off()
    else if (action !== 'status') throw new Error('schedule takes on, off or status')
    const now = await schedule.status(week)
    if (options.json) return print(JSON.stringify(now))
    print(now.on ? `On. Next run: ${now.next ? new Date(now.next).toLocaleString() : 'not known'}` : 'Off')
  },

  // ---- used by the panel

  async start(options, [task]) {
    if (task === 'run') return start('run', ['run', ...(options.last ? ['--last'] : options.days ? ['--days', options.days] : options.week ? ['--week', options.week] : [])], null)
    if (task !== 'draft') throw new Error('start takes run or draft')
    const { id } = await savedWeek(options.week)
    return start('draft', ['draft', '--week', id, '--saved-answers'], id)
  },

  // Keeps answers typed so far: a list of { question, answer } on stdin.
  async answers(options) {
    const { id, rundown } = await savedWeek(options.week)
    let list
    try { list = JSON.parse(await new Response(process.stdin).text()) } catch { throw new Error('The answers are not valid JSON') }
    if (!Array.isArray(list) || !list.every((a) => typeof a?.question === 'string' && typeof a.answer === 'string')) throw new Error('Answers must be a list of questions and answers')
    const asked = new Set(rundown?.questions ?? [])
    await store.saveJson(id, 'answers.json', list.filter((a) => asked.has(a.question) && a.answer.trim()).map((a) => ({ question: a.question, answer: a.answer.trim().slice(0, 5000) })))
  },

  async copy(options) {
    const { id } = await savedWeek(options.week)
    const path = (await store.drafts(id)).at(-1)
    if (!path) throw new Error('There is no draft to copy')
    const result = await runProgram('sh', ['-c', 'exec wl-copy --type text/plain >/dev/null 2>&1'], { input: await readFile(path, 'utf8'), timeout: 5000 })
    if (!result.ok) throw new Error('The draft could not be copied')
  },

  async seen() {
    const status = await store.settle()
    if (['rundown', 'draft'].includes(status?.state) && !status.seen) await store.saveStatus({ ...status, seen: true })
  },

  async settle() { await store.settle({ grace: 0 }) },

  async draft(options) {
    const { id, evidence, rundown } = await savedWeek(options.week)
    const config = await store.loadConfig()
    withdraw(evidence, config)
    if (!articleInput(evidence)) throw new Error('Nothing from this week may feed an article. Change that with: weeklog repo <name> --article on, then run again')
    const questions = rundown?.questions ?? []
    const answers = options['saved-answers'] ? (await store.loadJson(id, 'answers.json')) ?? [] : await readAnswers(options, questions)
    await store.withLock(async () => {
      if (!options['no-answers']) await store.saveJson(id, 'answers.json', answers) // before anything can fail
      say('Writing the article...')
      await store.saveStatus({ state: 'working', task: 'draft', week: id, step: 'Writing the article' })
      try {
        const article = await writeArticle(evidence, answers, config)
        const path = await store.saveDraft(id, articleMarkdown(article))
        await store.saveStatus({ state: 'draft', task: 'draft', week: id, path, words: article.words, gaps: article.gaps.length })
        print(path)
        say(`${article.words} words, ${article.gaps.length} gaps to fill in.`)
        article.gaps.forEach((g) => say(`  ${clean(g)}`))
        if (article.removed.length) say(`Links that were not in your week were removed: ${clean(article.removed.join(', '))}`)
      } catch (error) {
        await store.saveStatus({ state: 'problem', task: 'draft', week: id, error: error.message })
        throw error
      }
    })
  },
}

// After a start or a wake-up the network, or the keyring that holds the GitHub
// login, may not be there yet. Without either, the week is still written from
// local work. This waits before taking the lock, so other runs can go ahead.
async function waitForGithub() {
  const pause = Number(process.env.WEEKLOG_RETRY_MS ?? 600_000)
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await viewer() } catch (error) { say(`GitHub could not be read (${error.message}). Waiting.`) }
    await new Promise((resolve) => setTimeout(resolve, pause))
  }
}

const rowFor = (setting, open) => ({ public: open, setting: setting.ignore ? 'ignored' : setting.article === null ? 'default' : setting.article ? 'on' : 'off' })
const aliasesOf = (r) => [r.name, r.name.split('/').at(-1), r.path, r.path.split('/').at(-1)]

async function readAnswers(options, questions) {
  if (options['no-answers'] || !questions.length) return []
  if (options.answers !== undefined) {
    const text = options.answers === '-' ? await new Response(process.stdin).text() : await readFile(options.answers, 'utf8')
    let list
    try { list = JSON.parse(text) } catch { throw new Error('The answers are not valid JSON') }
    if (!Array.isArray(list) || !list.every((a) => typeof a === 'string')) throw new Error('Answers must be a JSON list of strings, in the order of the questions')
    return pair(questions, list)
  }
  if (!process.stdin.isTTY) throw new Error('Answer the questions in a terminal, or use --answers or --no-answers')
  say('Your answers go into a public draft. Press Enter to skip a question.\n')
  const terminal = createInterface({ input: process.stdin, output: process.stderr })
  const list = []
  try { for (const [i, q] of questions.entries()) list.push(await terminal.question(`${i + 1}. ${clean(q)}\n> `)) } finally { terminal.close() }
  return pair(questions, list)
}

const pair = (questions, list) => questions.map((question, i) => ({ question, answer: (list[i] ?? '').trim() })).filter((a) => a.answer)

const [name, ...rest] = process.argv.slice(2)
if (!name || ['help', '--help', '-h'].includes(name)) print(HELP)
else {
  try {
    if (!Object.hasOwn(commands, name)) throw new Error(`Unknown command: ${name}. See: weeklog help`)
    const { values, positionals } = parseArgs({ args: rest, options: OPTIONS[name], allowPositionals: ['repo', 'start', 'schedule'].includes(name) })
    await commands[name](values, positionals)
  } catch (error) {
    say(`weeklog: ${clean(error.message)}`)
    process.exitCode = 1
  }
}
