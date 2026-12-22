import { access, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { applyEdits, modify, parse as jsonc } from 'jsonc-parser'
import { isMap, isSeq, parseDocument } from 'yaml'
import { parse as toml } from 'smol-toml'
import { isDeepStrictEqual } from 'node:util'
import { readEfforts, openCodeOptions, piOptions, claudeCapabilities } from './effort.mjs'

export const launcherClients = ['forge', 'jcode', 'smelt', 'webui']
// These configs keep one active model. HRX stores the selection for later switches.
export const switchClients = ['cline', 'aider', 'codewhale', 'smelt', 'forge', 'webui']
export const chatClients = ['pi', 'crush', 'droid', 'continue', 'cline', 'kilo', 'qwen', 'codewhale', 'aider', 'roo', ...launcherClients]
export const clients = ['codex', 'codex-ws', 'claude', 'opencode', 'omp', 'cursor', 'gemini', 'grok', 'antigravity-app', ...chatClients, 'antigravity']

async function firstExisting(paths) {
  for (const path of paths) {
    try { await access(path); return path } catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  return paths[0]
}

export async function clientFile(client) {
  const home = homedir()
  const profiles = join(process.env.CODEX_HOME || join(home, '.codex'), 'hrx', 'profiles', client)
  if (client === 'cline') return process.env.CLINE_PROVIDER_SETTINGS_PATH || join(process.env.CLINE_DATA_DIR || join(home, '.cline', 'data'), 'settings', 'providers.json')
  if (client === 'kilo') return join(home, '.config', 'kilo', 'kilo.jsonc')
  if (client === 'qwen') return join(home, '.qwen', 'settings.json')
  if (client === 'codewhale') return join(process.env.CODEWHALE_HOME || join(home, '.codewhale'), 'config.toml')
  if (client === 'aider') return join(home, '.aider.conf.yml')
  if (client === 'roo') return join(profiles, 'HRX.json')
  if (client === 'forge') return join(profiles, '.forge.toml')
  if (client === 'jcode') return join(profiles, 'config.toml')
  if (client === 'webui' || client === 'smelt') return join(profiles, 'connection.json')
  if (client === 'pi') return join(process.env.PI_CODING_AGENT_DIR || join(home, '.pi', 'agent'), 'models.json')
  if (client === 'crush') return join(process.env.CRUSH_GLOBAL_CONFIG || join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'crush'), 'crush.json')
  if (client === 'droid') return join(home, '.factory', 'settings.json')
  if (client === 'continue') return join(process.env.CONTINUE_GLOBAL_DIR || join(home, '.continue'), 'config.yaml')
  if (client === 'antigravity-app') return join(home, '.antigravity', 'settings.json')
  if (client === 'claude') return join(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json')
  if (client === 'opencode') {
    if (process.env.OPENCODE_CONFIG) return resolve(process.env.OPENCODE_CONFIG)
    const dir = join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode')
    return firstExisting(['opencode.jsonc', 'opencode.json'].map(name => join(dir, name)))
  }
  if (client === 'omp') {
    const root = join(home, process.env.PI_CONFIG_DIR || '.omp')
    const dir = process.env.PI_CODING_AGENT_DIR || (process.env.OMP_PROFILE ? join(root, 'profiles', process.env.OMP_PROFILE, 'agent') : join(root, 'agent'))
    return firstExisting(['models.yml', 'models.yaml'].map(name => join(dir, name)))
  }
  if (client === 'gemini') return join(home, '.gemini', '.env')
  if (client === 'grok') return join(home, '.grok', 'config.toml')
}

export async function legacyOmpConfig(path) {
  try { return await readFile(path.replace(/\.ya?ml$/, '.json'), 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error }
}

// Avoid interpreting provider-supplied IDs as config expressions, shell commands or JS object properties.
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9@][a-zA-Z0-9@._:/+-]{0,199}$/.test(id) &&
  !['constructor', 'prototype', '__proto__'].includes(id)

// Older gateways only report IDs. Prefer declared endpoints when present.
function supportsChat(row) {
  if (Array.isArray(row.supported_endpoints) && row.supported_endpoints.length)
    return row.supported_endpoints.some(path => typeof path === 'string' && /(^|\/)chat\/completions\/?$/.test(path))
  return !/(^|\/)(?:text-embedding|gpt-image|dall-e|whisper|tts|sora|omni-moderation)(?:-|$)/i.test(row.id)
}

export async function clientModels(settings, client, efforts) {
  if (client === 'antigravity-app') requireAntigravityHttps(settings.origin)
  const res = await fetch(settings.origin + (efforts ? '/models?format=efforts' : '/models'), {
    headers: { Authorization: 'Bearer ' + settings.key, Accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw Error('Không tải được danh mục model (HTTP ' + res.status + ').')
  const catalog = await res.json()
  const rows = Array.isArray(catalog?.data) ? catalog.data : []
  const filterChat = chatClients.includes(client) && settings.models !== undefined && settings.kind !== 'pass'
  const ids = [...new Set(rows.filter(row => validId(row?.id) && (!filterChat || supportsChat(row))).map(row => row.id))]
  if (client === 'cursor') {
    const aliases = ids.filter(id => id.startsWith('hrx/') && id.length > 4)
    if (!aliases.length) throw Error('Khóa chưa có alias hrx/. Trong nhóm Composite, thêm tuyến chính xác từ hrx/<tên> tới model nguồn rồi chạy lại.')
    return aliases
  }
  if (!ids.length) throw Error('Khóa chưa có model khả dụng cho ứng dụng.')
  if (efforts) readEfforts(rows, ids, efforts, client === 'antigravity')
  if (settings.kind === 'pass') {
    if (!ids.includes(settings.model)) throw Error('Model của đơn không còn trong danh mục.')
    return [settings.model]
  }
  return ids
}

export function requireAntigravityHttps(origin) {
  if (new URL(origin).protocol !== 'https:') throw Error('Antigravity App cần địa chỉ HTTPS của HRX.')
}

function jsonFields(source, changes) {
  let text = source.trim() ? source : '{}\n'
  const errors = []
  const root = jsonc(text, errors, { allowTrailingComma: true })
  if (errors.length || !root || typeof root !== 'object' || Array.isArray(root)) throw Error('Tệp cấu hình JSON không hợp lệ.')
  for (const [path, value] of changes) {
    const parent = root[path[0]]
    if (path.length > 1 && parent != null && (typeof parent !== 'object' || Array.isArray(parent) !== (path[0] === 'customModels')))
      throw Error('Cấu hình hiện tại không hợp lệ: ' + path[0])
    text = applyEdits(text, modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n' } }))
  }
  return text
}

// Old setup codes and paid passes stay scoped to one model.
export function selectedModels(client, settings, ids) {
  const { model, models } = settings
  if (models === undefined || settings.kind === 'pass') return [model]
  if (!chatClients.includes(client)) throw Error('Ứng dụng này không hỗ trợ chọn danh sách model.')
  const requested = models === 'all' ? ids : models
  const allowed = new Set(ids)
  if (!Array.isArray(requested) || !requested.length || !requested.includes(model) ||
      requested.some(id => !validId(id) || !allowed.has(id)))
    throw Error('Danh sách model không hợp lệ hoặc không còn được khóa cho phép. Chọn lại trên HRX.')
  return [...new Set([model, ...requested])]
}

function chatConfig(client, source, { origin, key, model, preferredEffort }, selected, efforts) {
  const models = selected.map(id => ({ id, name: 'HRX · ' + id, ...(client === 'pi' ? piOptions(efforts.get(id)) : {}) }))
  const name = models[0].name
  const q = JSON.stringify
  if (launcherClients.includes(client) || client === 'roo') {
    if (source.trim()) throw Error('Tệp riêng cho HRX đã tồn tại. Hãy kiểm tra trước khi thiết lập.')
    if (client === 'roo') {
      const apiConfigs = Object.fromEntries(models.map(({ id, name }) => [name, {
        apiProvider: 'openai', openAiBaseUrl: origin, openAiApiKey: key, openAiModelId: id,
      }]))
      return q({ providerProfiles: { currentApiConfigName: name, apiConfigs } }, null, 2) + '\n'
    }
    if (client === 'forge') return `[[providers]]
id = "hrx"
url = ${q(origin + '/chat/completions')}
models = ${q(origin + '/models')}
api_key_vars = "SUB2API_API_KEY"
response_type = "OpenAI"
auth_methods = ["api_key"]

[session]
provider_id = "hrx"
model_id = ${q(model)}
`
    if (client === 'jcode') return `[providers.hrx]
type = "openai-compatible"
base_url = ${q(origin)}
auth = "bearer"
api_key_env = "SUB2API_API_KEY"
default_model = ${q(model)}
requires_api_key = true

${selected.map(id => '[[providers.hrx.models]]\nid = ' + q(id)).join('\n\n')}
`
    if (client === 'webui' && /;/.test(origin)) throw Error('URL Open WebUI không được chứa dấu chấm phẩy.')
    return q({ origin, model }, null, 2) + '\n'
  }
  if (client === 'codewhale') {
    const existing = toml(source)
    if (existing.providers?.hrx) throw Error('CodeWhale đã có nhà cung cấp hrx.')
    const text = source + (source ? '\n' : '') + `[providers.hrx]
kind = "openai-compatible"
base_url = ${q(origin)}
api_key = ${q(key)}
model = ${q(model)}
`
    toml(text)
    return text
  }
  if (client === 'aider') {
    const doc = parseDocument(source.trim() ? source : '{}')
    if (doc.errors.length || !isMap(doc.contents)) throw Error('Cấu hình Aider không hợp lệ.')
    doc.set('openai-api-base', origin)
    doc.set('openai-api-key', key)
    doc.set('model', 'openai/' + model)
    return doc.toString()
  }
  if (client === 'continue') {
    const doc = parseDocument(source.trim() ? source : 'name: HRX\nversion: 1.0.0\nschema: v1\nmodels: []\n')
    const entries = doc.get('models')
    if (doc.errors.length || !isMap(doc.contents) || (doc.has('models') &&
        (!isSeq(entries) || entries.toJSON().some(entry => models.some(item => item.name === entry?.name)))))
      throw Error('Kiểm tra danh sách models trong config.yaml. Không ghi đè model HRX có sẵn.')
    if (!doc.has('models')) doc.set('models', doc.createNode([]))
    for (const { id, name } of models) doc.addIn(['models'], { name, provider: 'openai', model: id, apiBase: origin, apiKey: key })
    return doc.toString()
  }
  const errors = []
  const doc = jsonc(source.trim() ? source : '{}', errors, { allowTrailingComma: true })
  if (errors.length || !doc || typeof doc !== 'object' || Array.isArray(doc)) throw Error('Tệp cấu hình JSON không hợp lệ.')
  if (client === 'cline') {
    // Cline CLI 3, @cline/core 0.2.3. VS Code stores its credentials separately.
    const id = 'openai-compatible'
    if (source.trim() && (doc.version !== 1 || !doc.providers)) throw Error('Cần cấu hình Cline CLI 3 phiên bản 1.')
    const entry = { settings: { provider: id, model, baseUrl: origin, apiKey: key }, tokenSource: 'manual', updatedAt: new Date().toISOString() }
    const text = jsonFields(source.trim() ? source : '{"version":1,"modes":{},"providers":{}}', [
      [['providers', id], entry], [['lastUsedProvider'], id],
    ])
    try { JSON.parse(text) } catch { throw Error('Cline cần tệp JSON hợp lệ, không có chú thích.') }
    return text
  }
  if (client === 'qwen') {
    const entries = doc.modelProviders?.openai ?? []
    if (!Array.isArray(entries) || entries.some(entry => selected.includes(entry?.id)) || doc.env?.HRX_QWEN_API_KEY ||
      (doc.security?.auth && (typeof doc.security.auth !== 'object' || Array.isArray(doc.security.auth)))) {
      throw Error('Kiểm tra model và khóa HRX đã có trong settings.json của Qwen Code.')
    }
    return jsonFields(source, [
      [['modelProviders', 'openai'], [...entries, ...models.map(item => ({ ...item, baseUrl: origin, envKey: 'HRX_QWEN_API_KEY' }))]],
      [['env', 'HRX_QWEN_API_KEY'], key], [['security', 'auth', 'selectedType'], 'openai'], [['model', 'name'], model],
    ])
  }
  if (client === 'kilo') {
    if (doc.provider?.hrx) throw Error('Kilo Code đã có nhà cung cấp hrx.')
    return jsonFields(source, [[['provider', 'hrx'], {
      name: 'HRX', npm: '@ai-sdk/openai-compatible', options: { baseURL: origin, apiKey: key },
      models: Object.fromEntries(models.map(({ id, name }) => [id, { name, ...openCodeOptions(efforts.get(id), 'chat', preferredEffort) }])),
    }]])
  }
  if (client === 'droid') {
    const entries = doc.customModels ?? []
    if (!Array.isArray(entries) || entries.some(entry => models.some(item => item.name === entry?.displayName)))
      throw Error('Kiểm tra danh sách customModels. Không ghi đè model HRX có sẵn.')
    const additions = models.map(({ id, name }) => ({ displayName: name, provider: 'generic-chat-completion-api', model: id, baseUrl: origin, apiKey: key }))
    return jsonFields(source, [[['customModels'], [...entries, ...additions]]])
  }
  if (doc.providers && Object.hasOwn(doc.providers, 'hrx')) throw Error('Đã có provider hrx trong cấu hình.')
  const provider = client === 'pi'
    ? { api: 'openai-completions', baseUrl: origin, apiKey: key, models }
    : { type: 'completions', base_url: origin, api_key: key, models }
  return jsonFields(source, [[['providers', 'hrx'], provider]])
}

// Only the launched app gets the key. Do not write shell startup files or put secrets in argv.
export function clientLaunch(client, file, { key, model, origin }) {
  const dir = dirname(file)
  const env = { SUB2API_API_KEY: key }
  if (client === 'forge') return { command: 'forge', args: [], env: { ...env, FORGE_CONFIG: dir } }
  if (client === 'jcode') return { command: 'jcode', args: ['--provider-profile', 'hrx'], env: { ...env, JCODE_HOME: dir } }
  if (client === 'smelt') return {
    command: 'smelt', args: ['--model', model, '--api-base', origin, '--api-key-env', 'SUB2API_API_KEY'], env,
  }
  if (client === 'webui') return {
    command: 'open-webui', args: ['serve', '--host', '127.0.0.1', '--port', '8787'], cwd: dir,
    env: {
      DATA_DIR: join(dir, 'data'), ENABLE_PERSISTENT_CONFIG: 'False', ENABLE_OPENAI_API: 'True',
      OPENAI_API_BASE_URL: origin, OPENAI_API_BASE_URLS: origin, OPENAI_API_KEY: key, OPENAI_API_KEYS: key,
      DEFAULT_MODELS: model,
    },
  }
  throw Error('Mở ứng dụng trực tiếp sau khi thiết lập.')
}

export function clientConfig(client, file, source, settings, ids, efforts = new Map()) {
  const { key, origin, model } = settings
  if (!ids.length || !ids.includes(model) || !ids.every(validId)) throw Error('Model không có trong danh mục của khóa.')
  const root = origin.replace(/\/v1$/, '')
  if (!/^[A-Za-z0-9._~+/=-]+$/.test(key) || /[{}\r\n]/.test(decodeURI(origin))) throw Error('Địa chỉ hoặc khóa không hợp lệ cho cấu hình ứng dụng.')
  if (chatClients.includes(client)) {
    if (/[!$\x00-\x1f]/.test(decodeURI(origin))) throw Error('Địa chỉ API chứa ký tự không hợp lệ cho ứng dụng.')
    return chatConfig(client, source, settings, selectedModels(client, settings, ids), efforts)
  }
  if (client === 'claude') {
    const roles = settings.claudeModels ?? {}
    if (typeof roles !== 'object' || Array.isArray(roles) ||
        Object.entries(roles).some(([role, id]) => !['opus', 'sonnet', 'haiku'].includes(role) || !ids.includes(id)))
      throw Error('Model Claude không còn trong danh mục của khóa. Chọn lại trên HRX.')
    const env = { ANTHROPIC_BASE_URL: root, ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_MODEL: model,
      ANTHROPIC_DEFAULT_OPUS_MODEL: roles.opus ?? model, ANTHROPIC_DEFAULT_SONNET_MODEL: roles.sonnet ?? model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: roles.haiku ?? model, CLAUDE_CODE_SUBAGENT_MODEL: model }
    for (const role of ['OPUS','SONNET','HAIKU']) {
      const field = 'ANTHROPIC_DEFAULT_' + role + '_MODEL'
      const caps = claudeCapabilities(env[field], efforts.get(env[field]))
      if (caps) env[field + '_SUPPORTED_CAPABILITIES'] = caps
    }
    if (settings.claudeModels) env.ANTHROPIC_SMALL_FAST_MODEL = env.ANTHROPIC_DEFAULT_HAIKU_MODEL
    // Claude Code 2.1.354 silently lowers settings.effortLevel=max to high.
    if (settings.preferredEffort === 'max' && efforts.get(model)?.includes('max')) env.CLAUDE_CODE_EFFORT_LEVEL = 'max'
    const fields = Object.entries(env).map(([name, value]) => [['env', name], value])
    if (settings.claudeModels) fields.push([['model'], model])
    if (settings.preferredEffort && efforts.get(model)?.includes(settings.preferredEffort)) fields.push([['effortLevel'], settings.preferredEffort])
    return jsonFields(source, fields)
  }
  if (client === 'antigravity-app') {
    requireAntigravityHttps(origin)
    return jsonFields(source, [
      [['gateway'], { enabled: true, url: origin.replace(/\/v1$/i, ''), apiKey: key, wireProtocol: 'openai' }],
      [['models', 'defaultModelId'], model],
      [['models', 'list'], ids.map(modelId => ({ modelId }))],
    ])
  }
  if (client === 'opencode' || client === 'omp') {
    const messages = settings.wire === 'messages'
    const responses = settings.wire === 'responses'
    if (client === 'opencode') {
      const npm = messages ? '@ai-sdk/anthropic' : responses ? '@ai-sdk/openai' : '@ai-sdk/openai-compatible'
      return jsonFields(source, [[['provider', 'hrx'], { name: 'HRX', npm, options: { baseURL: origin, apiKey: key },
        models: Object.fromEntries(ids.map(id => [id, { name: id, ...openCodeOptions(efforts.get(id), settings.wire, settings.preferredEffort) }])) }]])
    }
    const provider = { baseUrl: origin, apiKey: key, auth: 'apiKey', authHeader: true,
      api: messages ? 'anthropic-messages' : responses ? 'openai-responses' : 'openai-completions', models: ids.map(id => ({ id, name: id, ...piOptions(efforts.get(id)) })) }
    const document = parseDocument(source)
    if (document.errors.length) throw Error('Tệp models.yml không hợp lệ.')
    document.setIn(['providers', 'hrx'], provider)
    return document.toString()
  }
  if (client === 'gemini') {
    const fields = { GOOGLE_GEMINI_BASE_URL: root, GEMINI_API_KEY: key, GEMINI_MODEL: model, GOOGLE_GENAI_USE_VERTEXAI: 'false' }
    const lines = source.split(/\r?\n/).filter(line => !Object.keys(fields).some(k => new RegExp('^\\s*(?:export\\s+)?' + k + '\\s*=').test(line)))
    return [...lines, ...Object.entries(fields).map(([k, v]) => k + '=' + JSON.stringify(v)), ''].join('\n')
  }
  if (client === 'grok') {
    const doc = toml(source)
    const q = JSON.stringify
    const extra = ids.map(id => {
      const alias = 'hrx/' + id
      if (Object.hasOwn(doc.model || {}, alias)) throw Error('Model đã tồn tại trong cấu hình Grok: ' + alias)
      return '[model.' + q(alias) + ']\nmodel = ' + q(id) + '\nname = ' + q(alias) + '\nbase_url = ' + q(origin) + '\napi_key = ' + q(key) + '\napi_backend = "responses"\n'
    })
    const result = [source, ...extra].join('\n')
    toml(result)
    return result
  }
  throw Error('Ứng dụng không hỗ trợ ghi tệp cấu hình.')
}

// Models are appended on install. Reconcile by value, even if a user reordered the list.
function installedIndexes(before, after, current) {
  const added = after.slice(before?.length ?? 0)
  return added.map(item => {
    const index = current.findIndex(entry => isDeepStrictEqual(entry, item))
    if (index < 0 || current.some((entry, i) => i !== index && isDeepStrictEqual(entry, item)))
      throw Error('Model HRX đã thay đổi hoặc bị trùng. Kiểm tra cấu hình trước khi khôi phục.')
    return index
  }).sort((a, b) => b - a)
}

export function restoreClientConfig(client, state, current) {
  if (current === state.written) return state.original
  const conflict = () => { throw Error('Phần cấu hình HRX đã thay đổi. Lưu lại chỉnh sửa trước khi khôi phục.') }
  if (client === 'codewhale' && current?.startsWith(state.written)) {
    const remainder = current.slice(state.written.length)
    if (/^\s*\[/.test(remainder)) return (state.original ?? '') + '\n' + remainder
  }
  if (['codewhale', 'aider', 'roo', ...launcherClients].includes(client)) return conflict()
  if (!current || !['claude', 'opencode', 'omp', 'antigravity-app', ...chatClients].includes(client)) return conflict()
  if (client === 'continue') {
    const doc = parseDocument(current)
    if (doc.errors.length || !isSeq(doc.get('models'))) return conflict()
    const entries = doc.get('models').toJSON()
    const written = parseDocument(state.written).get('models').toJSON()
    const original = parseDocument(state.original ?? '')
    const indexes = installedIndexes(original.get('models')?.toJSON(), written, entries)
    for (const index of indexes) doc.deleteIn(['models', index])
    if (entries.length === indexes.length && !original.has('models')) doc.delete('models')
    return doc.toString()
  }
  if (client === 'omp') {
    const doc = parseDocument(current), before = parseDocument(state.original ?? ''), after = parseDocument(state.written)
    const path = ['providers', 'hrx']
    if (doc.errors.length || !isDeepStrictEqual(doc.toJS()?.providers?.hrx, after.toJS()?.providers?.hrx)) return conflict()
    if (before.hasIn(path)) doc.setIn(path, before.getIn(path, true))
    else doc.deleteIn(path)
    return doc.toString()
  }
  const before = jsonc(state.original || '{}'), after = jsonc(state.written), now = jsonc(current)
  if (client === 'qwen') {
    const entries = now?.modelProviders?.openai
    if (!Array.isArray(entries) || now.env?.HRX_QWEN_API_KEY !== after.env.HRX_QWEN_API_KEY ||
        now.security?.auth?.selectedType !== 'openai') return conflict()
    const indexes = installedIndexes(before.modelProviders?.openai, after.modelProviders.openai, entries)
    const changes = []
    if (indexes.some(index => entries[index].id === now.model?.name)) {
      changes.push([['model', 'name'], before.model?.name])
    } else if (now.model?.name !== before.model?.name) return conflict()
    for (const index of indexes) entries.splice(index, 1)
    changes.push([['modelProviders', 'openai'], entries.length || before.modelProviders?.openai ? entries : undefined],
      [['env', 'HRX_QWEN_API_KEY'], before.env?.HRX_QWEN_API_KEY],
      [['security', 'auth', 'selectedType'], before.security?.auth?.selectedType])
    return jsonFields(current, changes)
  }
  if (client === 'cline') {
    const id = 'openai-compatible'
    if (!isDeepStrictEqual(now?.providers?.[id]?.settings, after.providers[id].settings)) return conflict()
    const changes = [[['providers', id], before.providers?.[id]]]
    if (now.lastUsedProvider === id) changes.push([['lastUsedProvider'], before.lastUsedProvider])
    return jsonFields(current, changes)
  }
  if (client === 'kilo') {
    if (!isDeepStrictEqual(now?.provider?.hrx, after.provider.hrx)) return conflict()
    const path = !before.provider && Object.keys(now.provider).length === 1 ? ['provider'] : ['provider', 'hrx']
    return jsonFields(current, [[path, undefined]])
  }
  if (client === 'droid') {
    if (!Array.isArray(now?.customModels)) return conflict()
    const indexes = installedIndexes(before.customModels, after.customModels, now.customModels)
    for (const index of indexes) now.customModels.splice(index, 1)
    const remaining = now.customModels.length || before.customModels ? now.customModels : undefined
    return jsonFields(current, [[['customModels'], remaining]])
  }
  if (client === 'pi' || client === 'crush') {
    if (!isDeepStrictEqual(now?.providers?.hrx, after.providers.hrx)) return conflict()
    const path = !before.providers && Object.keys(now.providers).length === 1 ? ['providers'] : ['providers', 'hrx']
    return jsonFields(current, [[path, undefined]])
  }
  if (client === 'antigravity-app') {
    if (!isDeepStrictEqual(now?.gateway, after.gateway) ||
        !isDeepStrictEqual(now?.models?.defaultModelId, after.models.defaultModelId) ||
        !isDeepStrictEqual(now?.models?.list, after.models.list)) return conflict()
    const changes = [[['gateway'], before.gateway]]
    if (before.models == null && Object.keys(now.models).every(k => ['defaultModelId', 'list'].includes(k))) {
      changes.push([['models'], before.models])
    } else {
      for (const name of ['defaultModelId', 'list']) changes.push([['models', name], before.models?.[name]])
    }
    return jsonFields(current, changes)
  }
  const paths = client === 'opencode' ? [['provider', 'hrx']] : Object.keys(after.env).filter(k =>
    before.env?.[k] !== after.env[k]).map(k => ['env', k])
  const changes = paths.map(([group, name]) => {
    if (!isDeepStrictEqual(now?.[group]?.[name], after[group][name])) return conflict()
    return [[group, name], before[group]?.[name]]
  })
  if (client === 'claude') {
    for (const field of ['effortLevel','model']) {
      if (before[field] === after[field]) continue
      if (now[field] !== after[field]) return conflict()
      changes.push([[field], before[field]])
    }
  }
  return jsonFields(current, changes)
}
