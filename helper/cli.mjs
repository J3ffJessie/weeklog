import { parseArgs } from 'node:util'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { join } from 'node:path'
import { collect, settingFor, surveyRepos } from './evidence.mjs'
import { articleInput, mayDraft, rundownInputs } from './requests.mjs'
import { ask, models } from './ai.mjs'
import { readKey, removeKey, saveKey } from './keys.mjs'
import { checkAddress } from './net.mjs'
import { chosenService, serviceFor, SERVICES } from './services.mjs'
import { wordCount, writeArticle, writeRundown } from './write.mjs'
import { readSamples } from './samples.mjs'
import { articleMarkdown, rundownMarkdown, totalsLine } from './render.mjs'
import { notify } from './notify.mjs'
import { viewer } from './github.mjs'
import * as schedule from './schedule.mjs'
import * as store from './store.mjs'
import { start } from './jobs.mjs'
import { outdated, panelView, withdraw } from './view.mjs'
import { run as runProgram } from './exec.mjs'
import { lastDays, lastWeek, parseDate, weekOf } from './week.mjs'

const HELP = `weeklog: a weekly rundown of what you built, and a first draft of an article

  weeklog repos [--json]             list local repos and what may feed the article
  weeklog repo <name> [--article on|off|default] [--diffs on|off] [--ignore on|off]
  weeklog run [--last | --week DATE | --days N] [--dry-run]
                                     collect and write the rundown (default: this week so far)
                                     --dry-run prints what would be sent, and sends nothing
  weeklog ai [--json]                which AI writes, and what it may see
  weeklog ai use <service>|none      claude, codex, ollama, openai, gemini, openrouter or custom
  weeklog ai set [--model NAME] [--article-model NAME] [--url ADDRESS] [--context TOKENS]
  weeklog ai private on|off          whether work that is not public may be sent to it
  weeklog ai key [--remove]          read its API key from the terminal or stdin into the keyring
  weeklog ai models | check          list its models, or send it one harmless test sentence
  weeklog samples [--json]           past posts of yours that show the AI how you write, and their folder
  weeklog schedule on|off|status     write the finished week's rundown every week (Friday 16:00)
  weeklog schedule article on|off    whether that run writes the article too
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
  samples: { json: { type: 'boolean' } },
  schedule: { json: { type: 'boolean' } },
  show: { week: { type: 'string' }, json: { type: 'boolean' } },
  ai: { json: { type: 'boolean' }, model: { type: 'string' }, 'article-model': { type: 'string' }, url: { type: 'string' }, context: { type: 'string' }, remove: { type: 'boolean' } },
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
    const service = chosenService(config)
    const now = new Date()
    const days = options.days === undefined ? null : Number(options.days)
    if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 31)) throw new Error('--days takes a number from 1 to 31')
    const week = days ? lastDays(now, days) : options.week ? weekOf(parseDate(options.week), config.week) : options.last ? lastWeek(now, config.week) : weekOf(now, config.week)

    if (options['dry-run']) {
      const evidence = await collect(config, week)
      evidence.warnings.forEach((w) => say(`Warning: ${w}`))
      const to = service && { service: service.name, address: service.host, model: service.model, articleModel: service.articleModel, privateWork: service.private }
      return print(JSON.stringify({ to, week: evidence.week, totals: evidence.totals, rundownRequests: rundownInputs(evidence, service), articleRequest: articleInput(evidence, service, null, await sampleTexts()) }, null, 2))
    }
    if (options.scheduled) {
      const done = await store.loadJson(week.id, 'rundown.json')
      const saved = done && !done.errors.length && await store.loadJson(week.id, 'evidence.json')
      if (saved && !outdated(saved) && !saved.partial && Date.parse(saved.savedAt) >= week.end.getTime()) {
        say('This week was collected already.')
        return store.withLock(() => writeWeekly(week.id, withdraw(saved, config), config, service))
      }
      await waitForGithub()
    }
    await store.withLock(async () => {
      const step = async (text) => { say(text + '...'); await store.saveStatus({ state: 'working', task: 'run', week: week.id, step: text }) }
      try {
        await step('Collecting')
        const evidence = await collect(config, week)
        evidence.savedAt = new Date().toISOString()
        await store.saveJson(week.id, 'evidence.json', evidence)
        const rundown = await writeRundown(evidence, service, { step })
        await store.saveJson(week.id, 'rundown.json', rundown)
        const markdown = rundownMarkdown(evidence, rundown)
        await store.write(join(store.weekDir(week.id), 'rundown.md'), markdown)
        const failed = rundown.errors.length > 0
        await store.saveStatus({ state: failed ? 'problem' : 'rundown', task: 'run', week: week.id, partial: evidence.partial, error: rundown.errors[0] })
        print(markdown)
        say(`Saved in ${store.weekDir(week.id)}`)
        if (rundown.dropped) say(`${rundown.dropped} highlights without valid evidence were left out.`)
        if (!service) say('No AI is chosen, so this is a plain list. Choose one with: weeklog ai use <service>')
        else if (mayDraft(evidence, service)) say(`Next: weeklog draft --week ${week.id}`)
        else if (evidence.repos.length) say('Nothing from this week may feed an article. See: weeklog repos')
        if (options.scheduled && !failed && await writeWeekly(week.id, evidence, config, service)) return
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

  async samples(options) {
    const { folder, files, skipped } = await readSamples()
    const list = files.map((f) => ({ name: f.name, words: wordCount(f.text) }))
    if (options.json) return print(JSON.stringify({ folder, files: list, skipped }))
    print(list.length ? list.map((f) => `${f.name}  (${f.words} words)`).join('\n') : 'No samples yet.')
    if (skipped.length) say(`Not used: ${skipped.join(', ')}. Weeklog reads the 5 newest plain text files (.md, .txt or no ending) of 50 words or more.`)
    say(`Put posts you wrote in ${folder}`)
  },

  async schedule(options, [action = 'status', value]) {
    if (action === 'article') {
      if (!['on', 'off'].includes(value)) throw new Error('schedule article takes on or off')
      await store.setWeeklyArticle(value === 'on')
    }
    const { week, weeklyArticle } = await store.loadConfig()
    if (action === 'on') await schedule.on(week)
    else if (action === 'off') await schedule.off()
    else if (!['status', 'article'].includes(action)) throw new Error('schedule takes on, off, status or article')
    const now = { ...await schedule.status(week), article: weeklyArticle === true }
    if (options.json) return print(JSON.stringify(now))
    print(now.on ? `On. Next run: ${now.next ? new Date(now.next).toLocaleString() : 'not known'}, ${now.article ? 'with' : 'without'} an article` : 'Off')
  },

  async ai(options, [action = 'status', value]) {
    if (action === 'use') {
      if (value !== 'none') serviceFor(await store.loadConfig(), value ?? '')
      await store.useAi(value === 'none' ? null : value)
    }
    const config = await store.loadConfig()
    const service = chosenService(config)
    if (!['status', 'use'].includes(action) && !service) throw new Error('Choose an AI first: weeklog ai use <service>')
    if (action === 'set') await store.setAi(service.id, aiChange(service, options))
    else if (action === 'private') {
      if (!['on', 'off'].includes(value)) throw new Error('private takes on or off')
      if (service.local) throw new Error(`${service.name} runs on this computer, so nothing is sent away`)
      await store.setAi(service.id, { private: value === 'on' })
    } else if (action === 'key') {
      if (service.kind !== 'api') throw new Error(`${service.name} needs no key`)
      if (!service.url) throw new Error('Set the address first')
      if (options.remove) await removeKey(service)
      else await saveKey(service, await readSecret(`API key for ${service.name}: `))
    } else if (action === 'models') {
      const names = await models(service)
      return print(options.json ? JSON.stringify(names) : names.join('\n'))
    } else if (action === 'check') {
      await ask('check', { test: 'hello' }, service, { timeout: 55_000 })
      return print(options.json ? '{"ok":true}' : `${service.name} answered.`)
    } else if (!['status', 'use'].includes(action)) throw new Error('ai takes use, set, private, key, models or check')
    const state = await aiState(await store.loadConfig())
    if (options.json) return print(JSON.stringify(state))
    const now = state.services.find((s) => s.id === state.use)
    if (!now) return print(`No AI is chosen, so nothing is sent.\nChoose from: ${Object.keys(SERVICES).join(', ')}`)
    const noModel = now.defaultModel ? `${now.name}'s default` : 'not chosen'
    print([`AI:            ${now.name}${now.host ? ` (${now.host})` : ''}`, `Models:        ${now.model ?? noModel} for the rundown, ${now.articleModel ?? noModel} for articles`,
      ...(now.hasKey === null ? [] : [`API key:       ${now.hasKey ? 'saved in the keyring' : 'none'}`]),
      `Private work:  ${now.local ? 'stays on this computer' : now.private ? 'may be sent' : 'not sent'}`].join('\n'))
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
    const service = chosenService(config)
    if (!service) throw new Error('No AI is chosen. Choose one in Setup, or with: weeklog ai use <service>')
    if (outdated(evidence)) throw new Error('This week was collected by an earlier version of weeklog, which was less strict about what is public. Collect it again first')
    if (!mayDraft(evidence, service)) throw new Error('Nothing from this week may feed an article. Change that with: weeklog repo <name> --article on, then run again')
    const questions = rundown?.questions ?? []
    const answers = options['saved-answers'] ? (await store.loadJson(id, 'answers.json')) ?? [] : await readAnswers(options, questions)
    await store.withLock(async () => {
      if (!options['no-answers']) await store.saveJson(id, 'answers.json', answers) // before anything can fail
      await writeDraft(id, evidence, answers, service)
    })
  },
}

// Called with the lock held. Saves a new draft and says what to look at.
async function writeDraft(id, evidence, answers, service) {
  say('Writing the article...')
  await store.saveStatus({ state: 'working', task: 'draft', week: id, step: 'Writing the article' })
  try {
    const article = await writeArticle(evidence, answers, service, { samples: await sampleTexts() })
    const path = await store.saveDraft(id, articleMarkdown(article))
    await store.saveStatus({ state: 'draft', task: 'draft', week: id, path, words: article.words, gaps: article.gaps.length, repeated: article.repeated.length })
    print(path)
    say(`${article.words} words, ${article.gaps.length} gaps to fill in.`)
    article.gaps.forEach((g) => say(`  ${clean(g)}`))
    if (article.repeated.length) say(`Check these, which are also in your samples: ${clean(article.repeated.map((r) => `"${r}"`).join(', '))}`)
    if (article.removed.length) say(`Links that were not in your week were removed: ${clean(article.removed.join(', '))}`)
  } catch (error) {
    await store.saveStatus({ state: 'problem', task: 'draft', week: id, error: error.message })
    throw error
  }
}

// The weekly run's own article, where the user switched that on. One is enough:
// more are written only when asked for.
async function writeWeekly(id, evidence, config, service) {
  if (!config.weeklyArticle || !mayDraft(evidence, service) || (await store.drafts(id)).length) return false
  try {
    await writeDraft(id, evidence, (await store.loadJson(id, 'answers.json')) ?? [], service)
    await notify('Your week and a first draft are ready', totalsLine(evidence.totals))
  } catch (error) {
    say(`The article could not be written: ${error.message}`)
    await notify('Your article could not be written', 'The rundown is ready. Open weeklog to see why and try again')
    process.exitCode = 1
  }
  return true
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

const sampleTexts = async () => (await readSamples()).files.map((f) => f.text)

function aiChange(service, options) {
  const change = {}
  if (options.url !== undefined) {
    if (!SERVICES[service.id].editableUrl && service.kind !== 'ollama') throw new Error(`The address of ${service.name} is fixed`)
    const url = checkAddress(options.url)
    // What was allowed for one address says nothing about another.
    if (url !== service.url) Object.assign(change, { url, private: undefined, model: undefined, articleModel: undefined })
    if (service.kind === 'ollama') serviceFor({ ai: { services: { ollama: { url } } }, models: {} }, 'ollama')
  }
  for (const [option, key] of [['model', 'model'], ['article-model', 'articleModel']]) {
    if (options[option] === undefined) continue
    const name = options[option].trim()
    if (/[\s\u0000-\u001f]/.test(name) || name.startsWith('-') || name.length > 200) throw new Error('That is not the name of a model')
    change[key] = name || undefined
  }
  if (options.context !== undefined) {
    const context = Number(options.context)
    if (!Number.isInteger(context) || context < 8192) throw new Error('--context takes a number of tokens, 8192 or more')
    change.context = context
  }
  if (options.url === undefined && !Object.keys(change).length) throw new Error('Nothing to change: give --model, --article-model, --url or --context')
  return change
}

// Only the chosen service's key is looked up, so the keyring is not opened for nothing.
async function aiState(config) {
  const services = []
  for (const id of Object.keys(SERVICES)) {
    const s = serviceFor(config, id)
    const row = { id, name: s.name, local: s.local, host: s.host ?? '', url: s.url ?? '', private: s.private, needsKey: s.needsKey === true, takesKey: s.kind === 'api', editableUrl: s.editableUrl === true, defaultModel: s.defaultModel === true, model: s.model, articleModel: s.articleModel, hasKey: null }
    if (id === config.ai.use && row.takesKey && s.url) {
      try { row.hasKey = Boolean(await readKey(s)) } catch (error) { row.hasKey = false; row.keyProblem = error.message }
    }
    services.push(row)
  }
  return { use: config.ai.use, services }
}

// Never taken as an argument, where other programs and the shell history could see it.
async function readSecret(question) {
  if (!process.stdin.isTTY) return new Response(process.stdin).text()
  process.stderr.write(question)
  const terminal = createInterface({ input: process.stdin, output: new Writable({ write: (chunk, encoding, done) => done() }), terminal: true })
  try { return await terminal.question('') } finally { terminal.close(); process.stderr.write('\n') }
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
    const { values, positionals } = parseArgs({ args: rest, options: OPTIONS[name], allowPositionals: ['repo', 'start', 'schedule', 'ai'].includes(name) })
    await commands[name](values, positionals)
  } catch (error) {
    say(`weeklog: ${clean(error.message)}`)
    process.exitCode = 1
  }
}
