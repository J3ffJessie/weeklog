// Builds what the AI is given. Nothing else in weeklog decides what leaves the
// machine, so the rules about private work can be read and tested here.
const ARTICLE_DIFF_LIMIT = 100_000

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

// Starting Claude can take longer than the answer, so repos share requests up to
// a size. They may mix private and public work: only the rundown is made from them.
const RUNDOWN_LIMIT = 200_000

export function rundownInputs(evidence) {
  const inputs = []
  let left = 0
  for (const repo of evidence.repos) {
    const part = { repo: repo.name, items: repo.items.map((i) => forAi(i)) }
    const size = JSON.stringify(part).length
    if (!inputs.length || size > left) { inputs.push({ repos: [] }); left = RUNDOWN_LIMIT }
    inputs.at(-1).repos.push(part)
    left -= size
  }
  return inputs
}

// For the questions and the article. Built from permitted items alone, never
// from the rundown, whose text may already mix in private work.
export function articleInput(evidence, answers = null) {
  let left = ARTICLE_DIFF_LIMIT
  const repos = []
  for (const repo of evidence.repos) {
    const items = repo.items.filter((i) => i.article === true).map((i) => {
      const diff = (i.diff ?? '').length <= left ? i.diff : ''
      left -= (diff ?? '').length
      return forAi(i, diff)
    })
    if (items.length) repos.push({ repo: repo.name, items })
  }
  if (!repos.length) return null
  const input = { week: { from: evidence.week.start.slice(0, 10), to: evidence.week.end.slice(0, 10) }, repos }
  if (answers) input.answers = answers
  return input
}
