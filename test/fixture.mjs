import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../helper/cli.mjs', import.meta.url))

// A throwaway home with real git repos, and stand-ins for gh, claude and codex that
// record what they were given.
export function fixture(t, github = {}) {
  const root = mkdtempSync(join(tmpdir(), 'weeklog-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = (name, text) => { const p = join(root, name); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return p }
  const fake = (name) => { const p = file(name, `#!${process.execPath}\nrequire(${JSON.stringify(fileURLToPath(new URL(`./fake-${name}.cjs`, import.meta.url)))})\n`); chmodSync(p, 0o755); return p }
  file('.gitconfig', '[user]\nname = Me\nemail = me@example.test\n[init]\ndefaultBranch = main\n[commit]\ngpgsign = false\n')
  mkdirSync(join(root, 'code'))
  file('data/config.json', JSON.stringify({ roots: [join(root, 'code')], repos: github.settings ?? {}, ai: github.ai ?? { use: 'claude', services: { claude: { private: true } } } }))
  file('github.json', JSON.stringify(github))
  const env = {
    PATH: process.env.PATH, HOME: root, TZ: 'America/Chicago', GIT_CONFIG_NOSYSTEM: '1', WEEKLOG_HOME: join(root, 'data'),
    WEEKLOG_GH: fake('gh'), WEEKLOG_CLAUDE: fake('claude'), WEEKLOG_CODEX: fake('codex'), WEEKLOG_SECRET_TOOL: fake('secret-tool'), WEEKLOG_SYSTEMD_RUN: fake('systemd-run'), WEEKLOG_SYSTEMCTL: fake('systemctl'), WEEKLOG_NOTIFY: fake('notify'), WEEKLOG_RETRY_MS: '10', XDG_CONFIG_HOME: join(root, '.config'), FAKE_ROOT: root,
  }
  const fx = {
    root, env, file,
    data: (name) => join(root, 'data', name),
    json: (name) => JSON.parse(readFileSync(join(root, 'data', name), 'utf8')),
    requests: () => existsSync(join(root, 'requests')) ? readFileSync(join(root, 'requests'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [],
    reply: (value) => file('reply.json', JSON.stringify(value)),
    git: (repo, args, extra = {}) => execFileSync('git', ['-C', join(root, 'code', repo), ...args], { env: { ...env, ...extra }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim(),
    repo(name, remote, remoteName = 'origin') {
      mkdirSync(join(root, 'code', name), { recursive: true })
      fx.git(name, ['init', '-q'])
      if (remote) fx.git(name, ['remote', 'add', remoteName, `https://github.com/${remote}.git`])
    },
    commit(repo, message, { date = '2026-03-03T12:00:00-06:00', files = { 'a.txt': message + '\n' }, email } = {}) {
      for (const [name, text] of Object.entries(files)) file(join('code', repo, name), text)
      fx.git(repo, ['add', '-A', '-f'])
      fx.git(repo, ['commit', '-q', '--allow-empty', '-m', message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, ...(email && { GIT_AUTHOR_EMAIL: email }) })
      return fx.git(repo, ['rev-parse', 'HEAD'])
    },
    // Updates the clone's record of the remote, and what the stand-in for GitHub has.
    push(repo, remote = 'origin', branch = 'main') {
      fx.git(repo, ['update-ref', `refs/remotes/${remote}/${branch}`, 'HEAD'])
      const name = fx.git(repo, ['remote', 'get-url', remote]).replace(/^https:\/\/github\.com\/|\.git$/g, '').toLowerCase()
      const path = join(root, 'heads.json')
      const all = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
      all[name] = { ...all[name], [branch]: { oid: fx.git(repo, ['rev-parse', 'HEAD']), history: fx.git(repo, ['rev-list', 'HEAD']).split('\n') } }
      writeFileSync(path, JSON.stringify(all))
    },
    run: (args, { input = '', env: extra } = {}) => new Promise((resolve) => {
      const child = spawn(process.execPath, [CLI, ...args], { env: { ...env, ...extra } })
      let out = '', err = ''
      child.stdout.on('data', (d) => { out += d })
      child.stderr.on('data', (d) => { err += d })
      child.stdin.end(input)
      child.on('close', (code) => resolve({ code, out, err }))
    }),
    async evidence(args = ['--week', '2026-03-03']) {
      const { code, err } = await fx.run(['run', ...args])
      if (code) throw new Error(err)
      const week = fx.json('status.json').week
      return fx.json(`weeks/${week}/evidence.json`)
    },
  }
  return fx
}

export const publicRepo = (name, extra = {}) => ({ nameWithOwner: name, visibility: 'PUBLIC', isFork: false, parent: null, ...extra })
export const pull = (n) => ({
  body: '', state: 'OPEN', createdAt: '2026-03-03T18:00:00Z', mergedAt: null, closedAt: null, additions: 1, deletions: 0, changedFiles: 1,
  headRepository: null, mergeCommit: null, commits: { nodes: (n.shas ?? []).map((oid) => ({ commit: { oid } })) }, ...n,
  url: `https://github.com/${n.baseRepository.nameWithOwner}/pull/${n.number}`,
})
