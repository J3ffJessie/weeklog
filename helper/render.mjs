const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
// Text from commits and the AI is shown as written, not as Markdown or HTML.
export const escape = (s) => String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').replace(/([\\`*_[\]<>])/g, '\\$1').replace(/\n+/g, ' ')

const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export function totalsLine(t) {
  const parts = [plural(t.commits, 'commit') + ` in ${plural(t.repos, 'repo')}`, `+${t.added.toLocaleString('en-US')} / -${t.deleted.toLocaleString('en-US')} lines`]
  if (t.pulls) parts.push(plural(t.pulls, 'pull request'))
  if (t.issues) parts.push(plural(t.issues, 'issue'))
  if (t.reviews) parts.push(plural(t.reviews, 'review'))
  return parts.join(', ')
}

function reference(item) {
  const label = item.type === 'commit' ? `\`${item.sha.slice(0, 7)}\`` : `${{ pr: 'PR', issue: 'issue', review: 'review of PR' }[item.type]} #${item.number}`
  return item.url ? `[${label}](${item.url})` : label
}

function permission(repo) {
  const allowed = repo.items.filter((i) => i.article).length
  if (allowed === repo.items.length) return 'may feed the article'
  if (allowed) return `${allowed} of ${repo.items.length} items may feed the article; the rest are not pushed or not public`
  return repo.article === false ? 'kept out of the article by your setting' : 'kept out of the article because it is not public or not pushed'
}

export function rundownMarkdown(evidence, rundown) {
  const out = [`# Week of ${day(evidence.week.start)} to ${day(evidence.week.end)}`, '', totalsLine(evidence.totals) + '.', '']
  if (evidence.partial) out.push('> **Partial.** Some sources could not be read:', ...evidence.warnings.map((w) => `> - ${escape(w)}`), '')
  if (rundown.errors.length) out.push('> **Some parts could not be written:**', ...rundown.errors.map((e) => `> - ${escape(e)}`), '')
  if (!evidence.repos.length) out.push('No activity found for this week.', '')
  for (const repo of evidence.repos) {
    const written = rundown.repos.find((r) => r.name === repo.name)
    const byId = new Map(repo.items.map((i) => [i.id, i]))
    out.push(`## ${escape(repo.name)}`, '', `*${repo.visibility}, ${permission(repo)}*`, '')
    if (written?.summary) out.push(escape(written.summary), '')
    if (rundown.ai && written && written.sent !== undefined && written.sent !== 'all') out.push(`*${written.sent === 'none' ? 'Not' : 'Partly not'} summarised: work that is not public is not sent to ${escape(rundown.ai.name)}.*`, '')
    for (const h of written?.highlights ?? []) {
      out.push(`- **${escape(h.title)}** ${escape(h.detail)} (${h.evidence.map((id) => reference(byId.get(id))).join(', ')})`)
    }
    if (written?.highlights.length) out.push('')
    out.push('<details><summary>Everything</summary>', '')
    for (const i of repo.items) out.push(`- ${reference(i)} ${escape(i.title)}${i.events ? ` (${i.events.join(', ')})` : ''}`)
    out.push('', '</details>', '')
  }
  return out.join('\n')
}

export const articleMarkdown = (article) => `# ${article.title}\n\n${article.body}\n`
