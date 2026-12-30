// Builds what the AI is given. Nothing else in weeklog decides what leaves the
// machine, so the rules about private work can be read and tested here.
const ARTICLE_DIFF_LIMIT = 100_000
const SAMPLES_LIMIT = 24_000

function forAi(item, diff = item.diff) {
  const out = { id: item.id, type: item.type, date: item.date.slice(0, 10), title: item.title }
  if (item.body) out.body = item.body
  if (item.events) out.events = item.events
  if (item.url) out.url = item.url
  if (item.fileCount !== undefined) Object.assign(out, { filesChanged: item.fileCount, linesAdded: item.add, linesDeleted: item.del })
  if (item.files?.length) out.files = item.files.map((f) => `${f.path} +${f.add} -${f.del}`)
  if (diff) out.changes = diff
  return out
}

// Cut at the end of a paragraph, unless that would lose half of it.
function shorten(text, length) {
  if (text.length <= length) return text
  const end = text.lastIndexOf('\n\n', length)
  return text.slice(0, end > length / 2 ? end : length)
}

const sizeOf = (value) => JSON.stringify(value, null, 1).length

// Makes repos fit a model that can read little: the largest extracts of code go
// first, then file names, then message bodies. Titles always stay.
function fit(repos, limit) {
  let size = sizeOf(repos)
  for (const key of ['changes', 'files', 'body']) {
    const items = repos.flatMap((r) => r.items).filter((i) => i[key]).map((i) => ({ i, size: sizeOf(i[key]) })).sort((a, b) => b.size - a.size)
    for (const item of items) {
      if (size <= limit) return repos
      delete item.i[key]
      size -= item.size
    }
  }
  if (sizeOf(repos) > limit) throw new Error('This week is too long for the chosen model. Choose one that reads more, or raise its limit with: weeklog ai set --context')
  return repos
}

// Work that is not public goes only to a service the user allowed it for. This
// holds on top of the settings of each repo.
const maySend = (item, service) => item.public === true || service.private === true

// Starting Claude can take longer than the answer, so repos share requests up to
// a size. They may mix private and public work: only the rundown is made from them.
const RUNDOWN_LIMIT = 200_000

export function rundownInputs(evidence, service) {
  if (!service) return []
  const limit = service.limit ?? RUNDOWN_LIMIT
  const inputs = []
  let left = 0
  for (const repo of evidence.repos) {
    const items = repo.items.filter((i) => maySend(i, service)).map((i) => forAi(i))
    if (!items.length) continue
    const [part] = service.limit ? fit([{ repo: repo.name, items }], limit) : [{ repo: repo.name, items }]
    const size = sizeOf(part)
    if (!inputs.length || size > left) { inputs.push({ repos: [] }); left = limit }
    inputs.at(-1).repos.push(part)
    left -= size
  }
  return inputs
}

// For the questions and the article. Built from permitted items alone, never
// from the rundown, whose text may already mix in private work.
// Whether anything may feed an article, without building the request.
export const mayDraft = (evidence, service) => service !== null && evidence.repos.some((r) => r.items.some((i) => i.article === true && maySend(i, service)))

// samples: the user's own past writing, given for the article alone.
export function articleInput(evidence, service, answers = null, samples = []) {
  if (!service) return null
  let left = ARTICLE_DIFF_LIMIT
  const repos = []
  for (const repo of evidence.repos) {
    const items = repo.items.filter((i) => i.article === true && maySend(i, service)).map((i) => {
      const diff = (i.diff ?? '').length <= left ? i.diff : ''
      left -= (diff ?? '').length
      return forAi(i, diff)
    })
    if (items.length) repos.push({ repo: repo.name, items })
  }
  if (!repos.length) return null
  // A model that reads little gets less of the samples too: the week matters more.
  // Each sample gets the same share, so that every one listed as used is.
  const share = Math.floor(Math.min(SAMPLES_LIMIT, service.limit ? service.limit / 4 : Infinity) / samples.length)
  const style = samples.map((text) => shorten(text, share))
  if (service.limit) fit(repos, service.limit - (answers ? sizeOf(answers) : 0) - (style.length ? sizeOf(style) : 0))
  const input = { week: { from: evidence.week.start.slice(0, 10), to: evidence.week.end.slice(0, 10) }, repos }
  if (answers) input.answers = answers
  if (style.length) input.styleSamples = style
  return input
}
