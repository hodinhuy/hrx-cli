import { parse } from 'smol-toml'
import { isDeepStrictEqual } from 'node:util'

// Existing clients and backups depend on these exact delimiters.
const begin = '# >>> codex-unlimited provider'
const end = '# <<< codex-unlimited provider'
const managed = ' # codex-unlimited'

export function delivery(text) {
  const m = /^hrx1\.([\w-]+)\.(hrxs_[\w-]{43})$/.exec(text.trim())
  if (!m) throw Error('Mã giao hàng không hợp lệ. Sao chép mã đầy đủ từ người bán.')
  const url = new URL(Buffer.from(m[1], 'base64url').toString('utf8'))
  if (
    url.href !== url.origin + '/' ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  )
    throw Error('Địa chỉ dịch vụ không hợp lệ.')
  return { origin: url.origin, code: m[2] }
}

function sameOthers(a, b, fields, features) {
  for (const obj of [a, b]) {
    for (const field of fields) delete obj[field]
    if (obj.features) {
      for (const field of Object.keys(features)) delete obj.features[field]
      if (!Object.keys(obj.features).length) delete obj.features
    }
    if (obj.model_providers) {
      delete obj.model_providers.hrx
      if (!Object.keys(obj.model_providers).length) delete obj.model_providers
    }
  }
  if (!isDeepStrictEqual(a, b))
    throw Error('Không thể chỉnh cấu hình hiện tại mà vẫn giữ nguyên các tùy chọn khác.')
}
function quote(s) {
  return JSON.stringify(s)
}
export function configure(text, origin, model, key, apiKeySetup, catalogPath) {
  const original = parse(text)
  if (original.model_providers?.hrx || text.includes(begin) || text.includes(end))
    throw Error('Provider hrx đã tồn tại trong cấu hình.')
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(nl),
    replaced = {}
  const values = { model, model_provider: 'hrx' }
  if (!apiKeySetup || apiKeySetup.openai) values.web_search = apiKeySetup ? 'live' : 'disabled'
  if (apiKeySetup) values.review_model = model
  if (apiKeySetup?.effort) values.model_reasoning_effort = apiKeySetup.effort
  if (catalogPath) values.model_catalog_json = catalogPath
  const fields = Object.keys(values)
  const injected = []
  for (const field of fields) {
    const line = field + ' = ' + quote(values[field]) + managed
    const firstTable = lines.findIndex((s) => /^\s*\[/.test(s))
    const idx = lines.findIndex(
      (s, i) => (firstTable < 0 || i < firstTable) && new RegExp('^\\s*' + field + '\\s*=').test(s),
    )
    if (idx >= 0) {
      replaced[field] = { old: lines[idx], line }
      lines[idx] = line
    } else {
      if (Object.hasOwn(original, field))
        throw Error('Không thể tự cập nhật trường ' + field + ' trong TOML.')
      replaced[field] = { old: null, line }
      injected.push(line)
    }
  }
  const features = {}
  if (apiKeySetup) {
    if (!catalogPath) features.api_key_model_discovery = true
    if (apiKeySetup.openai) features.image_generation = true
    if (apiKeySetup.websocket) features.responses_websockets_v2 = true
  }
  const featureTable = lines.findIndex(s => /^\s*\[features\]\s*(?:#.*)?$/.test(s))
  const firstTable = lines.findIndex(s => /^\s*\[/.test(s))
  const rootEnd = firstTable < 0 ? lines.length : firstTable
  const inline = lines.findIndex((s, i) => i < rootEnd && /^\s*features\s*=/.test(s))
  const changed = Object.entries(features).filter(([field, value]) => original.features?.[field] !== value)
  if (inline >= 0 && changed.length) {
    const entries = Object.entries({ ...original.features, ...features })
    if (entries.some(([, value]) => typeof value !== 'boolean'))
      throw Error('Không thể tự cập nhật bảng features nội tuyến này. Dùng hướng dẫn config.toml trong trang Khóa API.')
    const line = 'features = { ' + entries.map(([k, v]) => quote(k) + ' = ' + v).join(', ') + ' }' + managed
    replaced.features = { old: lines[inline], line }
    lines[inline] = line
  }
  for (const [field, value] of inline >= 0 ? [] : changed) {
    const fieldPath = 'features.' + field
    if (featureTable === -1) {
      const line = fieldPath + ' = ' + value + managed
      const old = lines.findIndex((s, i) => i < rootEnd && new RegExp('^\\s*features\\.' + field + '\\s*=').test(s))
      replaced[fieldPath] = { old: old < 0 ? null : lines[old], line }
      if (old < 0) injected.push(line)
      else lines[old] = line
      continue
    }
    const line = field + ' = ' + value + managed
    let i = featureTable + 1
    while (i < lines.length && !/^\s*\[/.test(lines[i])) {
      if (new RegExp('^\\s*' + field + '\\s*=').test(lines[i])) break
      i++
    }
    const exists = i < lines.length && !/^\s*\[/.test(lines[i])
    replaced[fieldPath] = { old: exists ? lines[i] : null, line }
    if (exists) lines[i] = line
    else lines.splice(featureTable + 1, 0, line)
  }
  const block = [
    begin,
    '[model_providers.hrx]',
    'name = ' + quote(apiKeySetup ? 'HRX API' : 'HRX'),
    'base_url = ' + quote(apiKeySetup ? origin : origin + '/api/v1/hrx/v1'),
    ...(apiKeySetup && !catalogPath ? ['model_catalog_url = ' + quote(origin + '/models')] : []),
    'wire_api = "responses"',
    'requires_openai_auth = false',
    'supports_websockets = ' + Boolean(apiKeySetup?.websocket),
    'experimental_bearer_token = ' + quote(key),
    ...(apiKeySetup?.openai ? ['http_headers = { "x-openai-actor-authorization" = "local-image-extension" }'] : []),
    end,
  ].join(nl)
  const base = [...injected, ...lines].join(nl)
  const result = base + nl + block + nl
  const configured = parse(result)
  if (
    configured.model !== model ||
    configured.model_provider !== 'hrx' ||
    configured.model_providers?.hrx?.experimental_bearer_token !== key ||
    Object.entries(features).some(([field, value]) => configured.features?.[field] !== value)
  )
    throw Error('Cấu hình HRX không hợp lệ.')
  sameOthers(original, configured, fields, features)
  return { text: result, patch: { replaced, block } }
}

export function restore(text, patch) {
  const nl = text.includes('\r\n') ? '\r\n' : '\n'
  let result = text
  const block = patch.block.replace(/\r?\n/g, nl)
  if (result.includes(begin) || result.includes(end)) {
    if (!result.includes(block))
      throw Error('Phần provider HRX đã được sửa. Hãy lưu các thay đổi đó trước khi khôi phục.')
    const start = result.indexOf(block)
    const left = result.slice(0, start).replace(/\r?\n$/, '')
    const right = result.slice(start + block.length).replace(/^\r?\n/, '')
    const separator = left && right && !left.endsWith('\n') && !right.startsWith(nl) ? nl : ''
    result = left + separator + right
  }
  const lines = result.split(nl)
  for (const { old, line } of Object.values(patch.replaced)) {
    const index = lines.indexOf(line)
    if (index !== -1) {
      if (old === null) lines.splice(index, 1)
      else lines[index] = old
    }
  }
  result = lines.join(nl)
  parse(result)
  return result
}
