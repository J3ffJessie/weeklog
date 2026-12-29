import { spawn } from 'node:child_process'

// Runs work over a list, a few at a time, keeping the order of the results.
export async function each(list, limit, work) {
  const results = new Array(list.length)
  let next = 0
  const worker = async () => { while (next < list.length) { const i = next++; results[i] = await work(list[i], i) } }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker))
  return results
}

// Runs a program without a shell. Resolves with its result whatever the exit
// code, so callers decide what a failure means.
export function run(command, args, { input = '', timeout = 30_000, env, cwd, maxBytes = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env: env ?? process.env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    const out = []
    const err = []
    let size = 0
    let failure = null
    const stop = (reason) => {
      failure ??= reason
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 2000).unref()
    }
    const timer = setTimeout(() => stop('timeout'), timeout)
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) stop('too much output')
      else out.push(chunk)
    })
    child.stderr.on('data', (chunk) => { if (err.length < 100) err.push(chunk) })
    child.stdin.on('error', () => {}) // the program may exit without reading its input
    child.stdin.end(input)
    let done = false
    const finish = (code, reason) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({
        ok: code === 0 && !failure,
        code,
        failure: failure ?? reason,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8').trim(),
      })
    }
    child.on('error', (error) => finish(null, error.code === 'ENOENT' ? `${command} not found` : error.message))
    child.on('close', (code) => finish(code, null))
  })
}
