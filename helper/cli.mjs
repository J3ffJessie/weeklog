import { parseArgs } from 'node:util'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { join } from 'node:path'
import { collect, settingFor, surveyRepos } from './evidence.mjs'
import { articleInput, rundownInputs } from './requests.mjs'
import { writeArticle, writeRundown } from './write.mjs'
import { articleMarkdown, rundownMarkdown, totalsLine } from './render.mjs'
import * as store from './store.mjs'
import { lastDays, lastWeek, parseDate, weekOf } from './week.mjs'

const HELP = `weeklog: a weekly rundown of what you built, and a first draft of an article

  weeklog repos [--json]             list local repos and what may feed the article
  weeklog repo <name> [--article on|off|default] [--diffs on|off] [--ignore on|off]
  weeklog run [--last | --week DATE | --days N] [--dry-run]
                                     collect and write the rundown (default: this week so far)
                                     --dry-run prints what would be sent, and sends nothing to Claude
  weeklog show [--week ID] [--json]  the newest rundown, or one by its folder name
  weeklog draft [--week ID] [--answers FILE|- | --no-answers]
                                     answer the questions, then write the article
`
const say = (text) => process.stderr.write(text + '\n')
const clean = (text) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
const print = (text) => process.stdout.write(clean(text).replace(/\n?$/, '\n'))

const OPTIONS = {
  repos: { json: { type: 'boolean' } },
  repo: { article: { type: 'string' }, diffs: { type: 'string' }, ignore: { type: 'string' } },
  run: { last: { type: 'boolean' }, week: { type: 'string' }, days: { type: 'string' }, 'dry-run': { type: 'boolean' } },
  show: { week: { type: 'string' }, json: { type: 'boolean' } },
  draft: { week: { type: 'string' }, answers: { type: 'string' }, 'no-answers': { type: 'boolean' } },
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
      return { name: r.name, path: r.path, visibility: r.visibility, article, diffs: setting.diffs || r.publicRemotes.length > 0 }
    })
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
    await store.withLock(async () => {
      const step = async (text) => { say(text + '...'); await store.saveStatus({ state: 'working', week: week.id, step: text }) }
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
        await store.saveStatus({ state: failed ? 'problem' : 'rundown', week: week.id, partial: evidence.partial, error: rundown.errors[0] })
        print(markdown)
        say(`Saved in ${store.weekDir(week.id)}`)
        if (rundown.dropped) say(`${rundown.dropped} highlights without valid evidence were left out.`)
        if (articleInput(evidence)) say(`Next: weeklog draft --week ${week.id}`)
        else if (evidence.repos.length) say('Nothing from this week may feed an article. See: weeklog repos')
        if (failed) { say('Some parts could not be written. The collected evidence is saved; run again to retry.'); process.exitCode = 1 }
      } catch (error) {
        await store.saveStatus({ state: 'problem', week: week.id, error: error.message })
        throw error
      }
    })
  },

  async show(options) {
    const { id, evidence, rundown } = await savedWeek(options.week)
    const drafts = await store.drafts(id)
    if (options.json) return print(JSON.stringify({ week: evidence.week, partial: evidence.partial, warnings: evidence.warnings, totals: evidence.totals, summary: totalsLine(evidence.totals), rundown, canDraft: articleInput(evidence) !== null, drafts }, null, 2))
    print(rundownMarkdown(evidence, rundown ?? { repos: [], errors: ['The rundown was not finished'], questions: [] }))
    drafts.forEach((path) => say(`Draft: ${path}`))
  },

  async draft(options) {
    const { id, evidence, rundown } = await savedWeek(options.week)
    // Permissions may have been withdrawn since the evidence was collected.
    const config = await store.loadConfig()
    for (const repo of evidence.repos) {
      const setting = settingFor(config, repo.aliases)
      if (setting.ignore || setting.article === false) repo.items.forEach((i) => { i.article = false })
    }
    if (!articleInput(evidence)) throw new Error('Nothing from this week may feed an article. Change that with: weeklog repo <name> --article on, then run again')
    const questions = rundown?.questions ?? []
    const answers = await readAnswers(options, questions)
    await store.withLock(async () => {
      say('Writing the article...')
      await store.saveStatus({ state: 'working', week: id, step: 'Writing the article' })
      try {
        const article = await writeArticle(evidence, answers, config)
        const path = await store.saveDraft(id, articleMarkdown(article))
        await store.saveJson(id, 'answers.json', answers)
        await store.saveStatus({ state: 'draft', week: id, path, words: article.words, gaps: article.gaps.length })
        print(path)
        say(`${article.words} words, ${article.gaps.length} gaps to fill in.`)
        article.gaps.forEach((g) => say(`  ${clean(g)}`))
        if (article.removed.length) say(`Links that were not in your week were removed: ${clean(article.removed.join(', '))}`)
      } catch (error) {
        await store.saveStatus({ state: 'problem', week: id, error: error.message })
        throw error
      }
    })
  },
}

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
    const { values, positionals } = parseArgs({ args: rest, options: OPTIONS[name], allowPositionals: name === 'repo' })
    await commands[name](values, positionals)
  } catch (error) {
    say(`weeklog: ${clean(error.message)}`)
    process.exitCode = 1
  }
}
