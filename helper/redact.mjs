// A safety net for text that is about to be stored or sent to the AI. It finds
// common shapes of secrets; it cannot promise to find every one.
const MARK = '[REDACTED]'

const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|pk|rk|whsec)[-_][A-Za-z0-9_-]{16,}/g,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.?[A-Za-z0-9_-]*/g,
]

const NAME = '[\\w.-]*(?:passw(?:or)?d|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth[_-]?key)[\\w.-]*'
const QUOTED = new RegExp(`(["']?${NAME}["']?\\s*(?::|=>|=)\\s*)(["'\`])(?!\\2)[^\\n]{4,}?\\2`, 'gi')
const BARE = new RegExp(`(^[+\\- ]?\\s*(?:export\\s+)?${NAME}\\s*[=:]\\s*)([^\\s"'\`({[<$][^\\s]{5,})`, 'gim')

function entropy(text) {
  const counts = new Map()
  for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1)
  let bits = 0
  for (const n of counts.values()) bits -= (n / text.length) * Math.log2(n / text.length)
  return bits
}

export function redact(text) {
  let out = String(text ?? '')
  for (const shape of SHAPES) out = out.replace(shape, MARK)
  return out
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@"'<>]+@/gi, `$1${MARK}@`)
    .replace(QUOTED, `$1$2${MARK}$2`)
    .replace(BARE, `$1${MARK}`)
    .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, (run) =>
      /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run) && entropy(run) > 4.3 ? MARK : run)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
}

// Trailers name people and tools, not work.
export const withoutTrailers = (text) =>
  String(text ?? '').replace(/^(?:co-authored-by|signed-off-by|reviewed-by|claude-session)\s*:.*$/gim, '').replace(/\n{3,}/g, '\n\n').trim()

const PRIVATE_FILE = [
  /(^|\/)\.env[^/]*$/i, /(^|\/)[^/]*\.env$/i, /\.(pem|key|p12|pfx|jks|keystore|kdbx|ovpn|tfstate|tfvars|sqlite3?|db)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)/i, /(^|\/)\.(npmrc|netrc|pypirc|pgpass|htpasswd)$/i,
  /(^|\/)(secrets?|credentials?)(\.[^/]*)?(\/|$)/i,
]
const NOISE_FILE = [
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|cargo\.lock|go\.sum|poetry\.lock|uv\.lock|composer\.lock|gemfile\.lock)$/i,
  /(^|\/)(node_modules|vendor|dist|build|\.next|coverage|__snapshots__|\.omc)\//i,
  /\.(min\.(js|css)|map|snap|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf|zip|gz)$/i,
]
export const mayShowDiff = (path) => ![...PRIVATE_FILE, ...NOISE_FILE].some((p) => p.test(path))
