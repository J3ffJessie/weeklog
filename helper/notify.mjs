import { readFile } from 'node:fs/promises'
import { run } from './exec.mjs'

const NOTIFY = process.env.WEEKLOG_NOTIFY || 'omarchy-notification-send'

// The plugin this copy belongs to. dev-install.sh puts the code one folder
// below the manifest.
async function pluginId() {
  for (const path of ['../manifest.json', '../../manifest.json']) {
    try { return JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8')).id } catch {}
  }
  return 'io.github.j3ffjessie.weeklog'
}

// A click opens the panel. Only fixed text and counts are shown, never the
// words of a commit. Without Omarchy there is nothing to notify, which is fine.
export async function notify(title, text) {
  await run(NOTIFY, ['-g', '󱀁', title, text, '--exec', 'omarchy-shell', 'shell', 'summon', await pluginId(), '{}'], { timeout: 10_000 })
}
