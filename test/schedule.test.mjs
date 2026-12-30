import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lastWeek } from '../helper/week.mjs'
import { fixture, publicRepo } from './fixture.mjs'

const unit = (fx, name) => join(fx.root, '.config/systemd/user', name)
const notes = (fx) => existsSync(join(fx.root, 'notified')) ? readFileSync(join(fx.root, 'notified'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
const scheduled = (fx, options) => fx.run(['run', '--last', '--scheduled'], options)
const status = async (fx) => JSON.parse((await fx.run(['schedule', 'status', '--json'])).out)

// A commit in the week that finished last, whenever the tests run.
function worked(t, github = {}) {
  const fx = fixture(t, { repos: [publicRepo('me/open')], ...github })
  fx.repo('open', 'me/open')
  const { end } = lastWeek(new Date(), { day: 5, hour: 16 })
  fx.commit('open', 'SECRETWORDS', { date: new Date(end.getTime() - 48 * 3600_000).toISOString() })
  fx.push('open')
  return fx
}

describe('schedule', { concurrency: 4 }, () => {
test('on and off write and remove exactly two units', async (t) => {
  const fx = fixture(t)
  assert.equal((await status(fx)).on, false)
  assert.match((await fx.run(['schedule', 'on'])).out, /^On\. Next run/)
  assert.match(readFileSync(unit(fx, 'weeklog.timer'), 'utf8'), /OnCalendar=Fri \*-\*-\* 16:00:00\n[\s\S]*Persistent=true/)
  assert.match(readFileSync(unit(fx, 'weeklog.service'), 'utf8'), /ExecStart=\/usr\/bin\/env ".*\/bin\/weeklog" run --last --scheduled/)
  assert.deepEqual([(await status(fx)).on, (await status(fx)).next], [true, '2026-03-06T22:00:00.000Z'])
  assert.equal((await fx.run(['schedule', 'off'])).out.trim(), 'Off')
  assert.equal(existsSync(unit(fx, 'weeklog.timer')) || existsSync(unit(fx, 'weeklog.service')), false)
  assert.match(readFileSync(join(fx.root, 'systemctl.log'), 'utf8'), /disable --now weeklog.timer\nclean --what=state weeklog.timer/)
})

test('the time follows the settings, and units of others are left alone', async (t) => {
  const fx = fixture(t)
  fx.file('data/config.json', JSON.stringify({ week: { day: 0, hour: 9 } }))
  await fx.run(['schedule', 'on'])
  assert.match(readFileSync(unit(fx, 'weeklog.timer'), 'utf8'), /OnCalendar=Sun \*-\*-\* 09:00:00/)
  writeFileSync(unit(fx, 'weeklog.service'), '[Service]\n')
  assert.match((await fx.run(['schedule', 'on'])).err, /belongs to something else/)
  await fx.run(['schedule', 'off'])
  assert.equal(readFileSync(unit(fx, 'weeklog.service'), 'utf8'), '[Service]\n')
})

test('real systemd accepts the units, from a folder with an awkward name', { skip: spawnSync('systemd-analyze', ['--version']).status !== 0 }, async (t) => {
  const fx = fixture(t)
  const copy = join(fx.root, 'a "b" $HOME 100% c')
  mkdirSync(copy)
  for (const name of ['helper', 'bin']) cpSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), join(copy, name), { recursive: true })
  spawnSync(process.execPath, [join(copy, 'helper/cli.mjs'), 'schedule', 'on'], { env: fx.env })
  const { status: code, stderr } = spawnSync('systemd-analyze', ['--user', 'verify', '--man=no', unit(fx, 'weeklog.timer'), unit(fx, 'weeklog.service')], { encoding: 'utf8' })
  assert.equal(stderr.split('\n').filter((l) => l.includes(fx.root)).join('\n'), '')
  assert.equal(code, 0)
  assert.equal((await status(fx)).on, true)
  rmSync(copy, { recursive: true })
  assert.equal((await status(fx)).on, false) // the plugin was removed
})

test('a scheduled run writes the finished week once, and says so without its words', async (t) => {
  const fx = worked(t)
  assert.equal((await scheduled(fx)).code, 0)
  assert.equal(fx.json('status.json').state, 'rundown')
  assert.equal(notes(fx).length, 1)
  assert.match(notes(fx)[0].join(' '), /ready to read 1 commit in 1 repo.*summon io\.github\.j3ffjessie\.weeklog /)
  assert.doesNotMatch(JSON.stringify(notes(fx)), /SECRETWORDS/)
  const requests = fx.requests().length
  assert.match((await scheduled(fx)).err, /collected already/)
  assert.equal(fx.requests().length, requests)
  assert.equal(notes(fx).length, 1)
})

test('it waits for GitHub, then goes on with local work', async (t) => {
  const fx = worked(t, { fail: true })
  const { code, err } = await scheduled(fx)
  assert.equal(code, 0)
  assert.equal(err.match(/Waiting/g).length, 3)
  assert.equal(fx.json('status.json').partial, true)
  // Once GitHub is back, another run is not taken for a repeat.
  fx.file('github.json', JSON.stringify({ repos: [publicRepo('me/open')] }))
  await scheduled(fx)
  assert.equal(fx.json('status.json').partial, false)
})

test('failures notify, and a quiet week does not', async (t) => {
  const fx = worked(t)
  fx.reply({ rundown: 'limit' })
  assert.equal((await scheduled(fx)).code, 1)
  assert.match(notes(fx)[0].join(' '), /could not be summarised/)
  const quiet = fixture(t)
  assert.equal((await scheduled(quiet)).code, 0)
  assert.equal(notes(quiet).length, 0)
})

test('the weekly run writes one article, in the style of the samples, only where that is on', async (t) => {
  const fx = worked(t)
  fx.file('data/samples/post', 'STYLEMARK is how I write things. '.repeat(20))
  assert.equal((await status(fx)).article, false)
  await scheduled(fx)
  assert.deepEqual(fx.requests().map((r) => r.kind), ['rundown', 'questions'])
  assert.equal(JSON.parse((await fx.run(['schedule', 'article', 'on', '--json'])).out).article, true)
  // The week is not collected again, but its article is still missing.
  fx.reply({ article: 'limit' })
  assert.equal((await scheduled(fx)).code, 1)
  assert.match(notes(fx).at(-1).join(' '), /article could not be written/)
  fx.reply({})
  assert.equal((await scheduled(fx)).code, 0)
  assert.deepEqual(fx.requests().map((r) => r.kind), ['rundown', 'questions', 'article', 'article'])
  assert.match(fx.requests().at(-1).input, /STYLEMARK/)
  assert.equal(fx.json('status.json').state, 'draft')
  assert.match(notes(fx).at(-1).join(' '), /week and a first draft are ready/)
  await scheduled(fx)
  assert.equal(fx.requests().length, 4)

  const fresh = worked(t)
  await fresh.run(['schedule', 'article', 'on'])
  assert.equal((await scheduled(fresh)).code, 0)
  assert.deepEqual(fresh.requests().map((r) => r.kind), ['rundown', 'questions', 'article'])
  assert.equal(notes(fresh).length, 1)
  await fresh.run(['run', '--last']) // by hand it still stops at the rundown
  assert.equal(fresh.requests().at(-1).kind, 'questions')
})

test('a run started by hand does not notify', async (t) => {
  const fx = worked(t)
  await fx.run(['run', '--last'])
  assert.equal(notes(fx).length, 0)
})
})
