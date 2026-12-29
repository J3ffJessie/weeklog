import { ask as askClaude } from './ai.mjs'
import { articleInput, rundownInputs } from './requests.mjs'

const oneLine = (s) => s.replace(/\s+/g, ' ').trim()

export async function writeRundown(evidence, config, { ask = askClaude, step = () => {} } = {}) {
  const options = { model: config.models.rundown, budget: config.budget.rundown }
  const errors = []
  let cost = 0
  let dropped = 0
  const attempt = async (what, kind, input) => {
    try {
      const reply = await ask(kind, input, options)
      cost += reply.cost
      return reply.output
    } catch (error) {
      errors.push(`${what}: ${error.message}`)
      return null
    }
  }
  const written = new Map()
  const inputs = rundownInputs(evidence)
  for (const [i, input] of inputs.entries()) {
    step(inputs.length > 1 ? `Writing the rundown (part ${i + 1} of ${inputs.length})` : 'Writing the rundown')
    const names = input.repos.map((r) => r.repo)
    const output = await attempt(names.join(', '), 'rundown', input)
    if (!output) continue
    for (const part of output.repos) if (names.includes(part.repo)) written.set(part.repo, part)
    const missing = names.filter((name) => !written.has(name))
    if (missing.length) errors.push(`${missing.join(', ')}: left out of the reply`)
  }
  const repos = evidence.repos.map((repo) => {
    const part = written.get(repo.name)
    // A highlight may only rest on items from its own repo.
    const known = new Set(repo.items.map((x) => x.id))
    const highlights = (part?.highlights ?? []).flatMap((h) => {
      const ids = [...new Set(h.evidence)].filter((id) => known.has(id))
      if (!ids.length) { dropped++; return [] }
      return [{ title: oneLine(h.title), detail: oneLine(h.detail), evidence: ids }]
    })
    return { name: repo.name, summary: part ? oneLine(part.summary) : null, highlights }
  })
  let questions = []
  const input = articleInput(evidence)
  if (input) {
    step('Choosing questions')
    questions = ((await attempt('Questions', 'questions', input))?.questions ?? []).map(oneLine).filter(Boolean).slice(0, 3)
  }
  return { v: 1, week: evidence.week.id, repos, questions, errors, dropped, cost }
}

export async function writeArticle(evidence, answers, config, { ask = askClaude } = {}) {
  const input = articleInput(evidence, answers)
  if (!input) return null
  const { output, cost } = await ask('article', input, { model: config.models.article, budget: config.budget.article })
  const { body, removed } = checkLinks(output.body, allowedLinks(input))
  return { title: oneLine(output.title).replace(/^#+\s*/, ''), body: body.trim(), removed, cost, words: wordCount(body), gaps: body.match(/\[Fill in:[^\]]*\]/gi) ?? [] }
}

const URL_SHAPE = /https?:\/\/[^\s<>()\[\]"'`]+/g
const trimUrl = (url) => url.replace(/[.,;:!?*_]+$/, '')

function allowedLinks(input) {
  const allowed = new Set()
  for (const repo of input.repos) {
    for (const item of repo.items) {
      if (!item.url) continue
      allowed.add(item.url)
      const [, base] = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\//.exec(item.url) ?? []
      if (base) { allowed.add(base); allowed.add(`${base}.git`) }
    }
  }
  for (const { answer } of input.answers ?? []) for (const url of answer.match(URL_SHAPE) ?? []) allowed.add(trimUrl(url))
  return allowed
}

// Takes out links the article was not given, so that neither a mistake nor text
// planted in a commit can put one there. The words of the link stay.
export function checkLinks(body, allowed) {
  const removed = []
  const ok = (url) => allowed.has(url) || allowed.has(url.replace(/\/$/, ''))
  const drop = (url) => { removed.push(url); return '' }
  const out = body
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => { removed.push('image'); return alt })
    .replace(/(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?[^)]*\)/g, (whole, words, url) => {
      if (ok(url) || url.startsWith('#')) return whole
      drop(url)
      return words
    })
    .replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, (line) => (/^\s*\[Fill in:/i.test(line) ? line : drop(line.trim())))
    .replace(/<\/?(?:a|img|script|iframe|style|link|object|embed|svg|video|audio|form)\b[^>]*>/gi, (tag) => drop(tag))
    .replace(URL_SHAPE, (match) => {
      const url = trimUrl(match)
      return ok(url) ? match : drop(url) + match.slice(url.length)
    })
    .replace(/<\s*>/g, '')
  return { body: out, removed }
}

export const wordCount = (body) => body.replace(/```[\s\S]*?```|\[Fill in:[^\]]*\]/gi, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
