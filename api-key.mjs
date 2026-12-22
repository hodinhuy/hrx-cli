import { effortLevels } from './effort.mjs'

function normalizeBase(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw Error('Địa chỉ API không hợp lệ.')
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash)
    throw Error('Dùng địa chỉ API HTTPS, hoặc HTTP trên localhost.')
  const base = url.href.replace(/\/+$/, '')
  return /\/v1$/i.test(base) ? base : base + '/v1'
}

export function apiKeySetup(input, url) {
  let data
  if (url) {
    data = { apiKey: input.trim(), baseUrl: url }
  } else {
    try {
      const match = /^hrxapi1\.([\w-]{1,24000})$/.exec(input.trim())
      if (!match) throw Error()
      data = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'))
    } catch {
      throw Error('Sao chép mã thiết lập trong trang Khóa API, hoặc chạy hrx setup <địa chỉ API> để nhập khóa trực tiếp.')
    }
  }
  if (typeof data?.apiKey !== 'string' || !/^[!-~]{1,4096}$/.test(data.apiKey) || /^(hrx1\.|hrxs_|hrxk_)/.test(data.apiKey))
    throw Error('Cần khóa API thường. Với mã gói HRX, dùng hrx activate.')
  if (data.effort !== undefined && !effortLevels.includes(data.effort)) throw Error('Mức suy luận không hợp lệ.')
  return {
    kind: 'api-key',
    ...(data.effort && { preferredEffort: data.effort }),
    origin: normalizeBase(data.baseUrl),
    key: data.apiKey,
    client: typeof data.client === 'string' ? data.client : undefined,
    cursorAliases: data.cursorAliases === true,
    wire: ['messages', 'responses', 'chat'].includes(data.wire) ? data.wire : 'chat',
    model: typeof data.model === 'string' ? data.model : '',
    ...(data.models !== undefined && { models: data.models }),
    ...(data.claudeModels !== undefined && { claudeModels: data.claudeModels }),
    openai: data.openai === true,
    websocket: data.websocket === true,
    localCatalog: data.localCatalog === true,
  }
}

export async function fetchCodexManifest(setup) {
  const res = await fetch(setup.origin + '/models?client_version=0.158.0', {
    headers: { Authorization: 'Bearer ' + setup.key, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw Error('Không tải được danh sách model Codex (HTTP ' + res.status + ').')
  const text = await res.text()
  let manifest
  try { manifest = JSON.parse(text) } catch { throw Error('Danh sách model Codex không hợp lệ.') }
  return { text, manifest }
}

// The Windows 0.142.5 client ignores remote provider discovery and rejects
// audio or missing base_instructions when importing a local catalog.
export function codexLocalCatalog(text, version) {
  if (version !== '0.142.5') return
  const manifest = JSON.parse(text)
  if (!manifest.models.some(m => m?.model_messages?.instructions_template || m?.base_instructions)) return
  for (const m of manifest.models) {
    if (!m || typeof m !== 'object') continue
    if (Array.isArray(m.input_modalities)) m.input_modalities = m.input_modalities.filter(v => v !== 'audio')
    m.base_instructions ??= m.model_messages?.instructions_template ?? ''
  }
  return JSON.stringify(manifest)
}

export async function apiKeyCatalog(setup) {
  const { text, manifest } = await fetchCodexManifest(setup)
  const models = Array.isArray(manifest?.models) ? manifest.models.filter(m =>
    typeof m?.slug === 'string' && /^[^\s\x00-\x1f\x7f]+$/u.test(m.slug) && (!m.visibility || m.visibility === 'list')
  ) : []
  if (!models.length) throw Error('Khóa này chưa có model Codex khả dụng.')
  const selected = models.find(m => m.slug === setup.model) || models[0]
  const efforts = Array.isArray(selected.supported_reasoning_levels)
    ? selected.supported_reasoning_levels.map(level => level?.effort).filter(v => typeof v === 'string') : []
  if (setup.preferredEffort && !efforts.includes(setup.preferredEffort)) {
    throw Error(selected.slug + ' không hỗ trợ mức ' + setup.preferredEffort + '. Chọn lại mức suy luận trên HRX.')
  }
  const effort = setup.preferredEffort || (efforts.includes(selected.default_reasoning_level)
    ? selected.default_reasoning_level : efforts.find(v => v !== 'none'))
  return { text, count: models.length, model: selected.slug, effort, levels: efforts }
}
