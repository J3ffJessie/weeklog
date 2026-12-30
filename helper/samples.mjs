import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { redact } from './redact.mjs'
import { home } from './store.mjs'

// Past writing the user put in a folder, so that drafts can sound like them. It
// is read only when an article is written, and only its style is wanted.
export const folder = () => join(home(), 'samples')
const MOST_FILES = 5
const MOST_BYTES = 2_000_000
const wordsIn = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? []

export async function readSamples() {
  await mkdir(folder(), { recursive: true, mode: 0o700 })
  const files = []
  const skipped = []
  for (const name of (await readdir(folder())).filter((n) => !n.startsWith('.')).sort()) {
    const path = join(folder(), name)
    const info = await stat(path).catch(() => null)
    if (!info?.isFile() || !/^[^.]+$|\.(md|markdown|mdx|txt)$/i.test(name) || info.size > MOST_BYTES) { skipped.push(name); continue }
    const text = plain(await readFile(path))
    if (text === null || wordsIn(text).length < 50) { skipped.push(name); continue } // too short to show a style
    files.push({ name, at: info.mtimeMs, text })
  }
  files.sort((a, b) => b.at - a.at)
  skipped.push(...files.splice(MOST_FILES).map((f) => f.name))
  return { folder: folder(), files, skipped }
}

// The name may say nothing about what is inside, so the contents decide.
function plain(bytes) {
  if (bytes.includes(0)) return null
  try { return prose(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return null }
}

// What shows how someone writes: no settings block, code, addresses or secrets.
export function prose(text) {
  return redact(text.replace(/\r\n/g, '\n')
    .replace(/^\uFEFF?---\n[\s\S]*?\n---\n/, '')
    .replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, '[code]')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, '')
    .replace(/<[^>\n]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')).replace(/\n{3,}/g, '\n\n').trim()
}

// Runs of eight words the draft shares with a sample but not with the week's
// material: a fact or a sentence that may have come from an old post.
export function repeated(body, samples, material) {
  const RUN = 8
  const runs = (text) => { const w = wordsIn(text); return w.slice(0, Math.max(0, w.length - RUN + 1)).map((_, i) => w.slice(i, i + RUN).join(' ')) }
  const old = new Set(samples.flatMap(runs))
  for (const run of runs(material)) old.delete(run)
  const words = wordsIn(body)
  const found = []
  for (let i = 0; i + RUN <= words.length; i++) {
    if (!old.has(words.slice(i, i + RUN).join(' '))) continue
    let end = i + RUN
    while (end < words.length && old.has(words.slice(end - RUN + 1, end + 1).join(' '))) end++
    found.push(words.slice(i, end).join(' '))
    i = end - 1
  }
  return found
}
