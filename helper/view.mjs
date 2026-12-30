import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { EVIDENCE_VERSION, settingFor } from './evidence.mjs'
import { mayDraft } from './requests.mjs'
import { wordCount } from './write.mjs'
import { chosenService } from './services.mjs'
import * as store from './store.mjs'

const ITEMS_SHOWN = 10

export const outdated = (evidence) => !(evidence.v >= EVIDENCE_VERSION)

// Permissions may have been withdrawn since the evidence was collected. New
// ones wait for the next run, which reads what they allow.
export function withdraw(evidence, config) {
  // Earlier versions called some commits public without asking GitHub.
  if (outdated(evidence)) evidence.repos.forEach((repo) => repo.items.forEach((i) => { i.public = false; i.article = false }))
  for (const repo of evidence.repos) {
    const setting = settingFor(config, repo.aliases ?? [repo.name])
    if (setting.ignore || setting.article === false) repo.items.forEach((i) => { i.article = false })
    else if (setting.article === null) repo.items.forEach((i) => { i.article = i.article && i.public })
  }
  return evidence
}

// The draft as it is on disk now, including any edits.
export async function readDraft(path) {
  const text = await readFile(path, 'utf8')
  const title = /^#\s+(.+)$/m.exec(text)?.[1].trim() ?? ''
  const body = text.replace(/^\s*#\s+.+\n/, '')
  return { path, title, words: wordCount(body), gaps: (body.match(/\[Fill in:[^\]]*\]/gi) ?? []).map((g) => g.slice(9, -1).trim()) }
}

// Everything the panel shows, in one reply.
export async function panelView(week) {
  const status = await store.settle()
  const config = await store.loadConfig()
  const service = chosenService(config)
  const ai = service && { id: service.id, name: service.name, local: service.local, private: service.private }
  const id = week ?? await store.latestWeek()
  const evidence = id && await store.loadJson(id, 'evidence.json')
  if (!evidence) return { v: 1, week: null, status, ai }
  withdraw(evidence, config)
  const rundown = await store.loadJson(id, 'rundown.json')
  const saved = (await store.loadJson(id, 'answers.json')) ?? []
  const drafts = await store.drafts(id)
  return {
    v: 1, status, ai, writer: rundown?.ai?.name ?? null, week: { ...evidence.week, id }, partial: evidence.partial, warnings: evidence.warnings, totals: evidence.totals,
    repos: evidence.repos.map((repo) => {
      const written = rundown?.repos.find((r) => r.name === repo.name)
      const allowed = repo.items.filter((i) => i.article).length
      return {
        name: repo.name, visibility: repo.visibility, article: allowed === repo.items.length ? 'all' : allowed ? 'some' : 'none',
        summary: written?.summary ?? '', sent: written?.sent ?? 'all', highlights: (written?.highlights ?? []).map((h) => h.title),
        items: written?.summary ? [] : repo.items.slice(0, ITEMS_SHOWN).map((i) => i.title), more: written?.summary ? 0 : Math.max(0, repo.items.length - ITEMS_SHOWN),
      }
    }),
    errors: rundown?.errors ?? [],
    questions: (rundown?.questions ?? []).map((question) => ({ question, answer: saved.find((a) => a.question === question)?.answer ?? '' })),
    canDraft: mayDraft(evidence, service), outdated: outdated(evidence), rundownPath: rundown ? join(store.weekDir(id), 'rundown.md') : null,
    draft: drafts.length ? await readDraft(drafts.at(-1)) : null, drafts: drafts.length,
  }
}
