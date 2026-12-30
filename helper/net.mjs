import * as http from 'node:http'
import * as https from 'node:https'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/

export const onThisComputer = (url) => LOOPBACK.test(new URL(url).hostname)

// An address weeklog may send work to: encrypted, or on this computer.
export function checkAddress(text) {
  let url
  try { url = new URL(String(text).trim()) } catch { throw new Error(`Not an address: ${text}`) }
  if (url.username || url.password || url.search || url.hash) throw new Error('The address may not hold a login, a ? or a #. A key is saved separately')
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.test(url.hostname))) {
    throw new Error('The address must start with https://. Plain http:// is only allowed for this computer')
  }
  return url.href.replace(/\/+$/, '')
}

// One request. Redirects are not followed, since they could carry the work or
// the key somewhere else. Local models can think for minutes before the first
// byte, so only the overall time is limited.
export async function request(address, { method = 'GET', headers = {}, body, timeout = 30_000, maxBytes = 16 * 1024 * 1024 } = {}) {
  const url = new URL(checkAddress(address))
  const data = body === undefined ? null : Buffer.from(JSON.stringify(body))
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, {
      method, agent: false,
      headers: { accept: 'application/json', 'user-agent': 'weeklog', ...(data && { 'content-type': 'application/json', 'content-length': data.length }), ...headers },
    })
    const timer = setTimeout(() => req.destroy(new Error('it took too long')), timeout)
    const fail = (error) => { clearTimeout(timer); reject(error) }
    req.on('error', fail)
    req.on('response', (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > maxBytes) req.destroy(new Error('the reply was too long'))
        else chunks.push(chunk)
      })
      res.on('error', fail)
      res.on('aborted', () => fail(new Error('the reply was cut off')))
      res.on('end', () => {
        clearTimeout(timer)
        let json = null
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
        resolve({ status: res.statusCode, json })
      })
    })
    req.end(data ?? undefined)
  })
}
