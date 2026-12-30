import { checkAddress, onThisComputer } from './net.mjs'

// The AI services weeklog can write with. Text hidden in a commit must find
// nothing to work with: most get a plain request that offers no tools. Codex
// always offers its models some, so there they are switched off and fenced in.
export const SERVICES = {
  claude: { name: 'Claude Code', kind: 'claude', host: 'anthropic.com' },
  codex: { name: 'Codex', kind: 'codex', host: 'openai.com', defaultModel: true },
  ollama: { name: 'Ollama', kind: 'ollama', url: 'http://127.0.0.1:11434', context: 16_384 },
  openai: { name: 'OpenAI', kind: 'api', url: 'https://api.openai.com/v1', needsKey: true, extra: { store: false } },
  gemini: { name: 'Google Gemini', kind: 'api', url: 'https://generativelanguage.googleapis.com/v1beta/openai', needsKey: true },
  // Only providers that neither keep the text nor train on it.
  openrouter: { name: 'OpenRouter', kind: 'api', url: 'https://openrouter.ai/api/v1', needsKey: true, extra: { provider: { data_collection: 'deny', zdr: true, require_parameters: true } } },
  custom: { name: 'Another service', kind: 'api', url: null, editableUrl: true },
}

// One service with the user's settings for it. Private work is allowed only
// where the user said so for this very service, or where it cannot leave.
export function serviceFor(config, id) {
  if (!Object.hasOwn(SERVICES, id)) throw new Error(`No AI service called ${id}. Choose from: ${Object.keys(SERVICES).join(', ')}, none`)
  const base = SERVICES[id]
  const saved = config.ai.services?.[id] ?? {}
  const service = { id, ...base }
  if (base.kind === 'ollama' || base.editableUrl) {
    if (saved.url) service.url = checkAddress(saved.url)
    if (base.kind === 'ollama' && !onThisComputer(service.url)) throw new Error('Ollama must run on this computer. For another machine choose: custom')
  }
  if (service.url) service.host = new URL(service.url).host
  service.local = base.kind === 'ollama'
  service.private = service.local || saved.private === true
  service.model = saved.model ?? (id === 'claude' ? config.models.rundown : null)
  service.articleModel = saved.articleModel ?? (id === 'claude' ? config.models.article : service.model)
  service.budget = config.budget
  const context = Number(saved.context ?? base.context) || null
  if (context) {
    if (context < 8192) throw new Error('config.json: context must be at least 8192')
    // Room is kept for the instructions and the reply. A token is taken as 3
    // characters, which is on the safe side.
    service.context = context
    service.limit = (context - 6000) * 3 - 5000
    if (service.limit < 1000) service.limit = 1000
  }
  return service
}

export const chosenService = (config) => (config.ai.use ? serviceFor(config, config.ai.use) : null)
