import http from 'node:http'
import https from 'node:https'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'
import { join } from 'node:path'
import { mkdir, readFile, writeFile, unlink, copyFile, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { parse, modify, applyEdits } from 'jsonc-parser'
import { toChat, toAntigravity } from './antigravity-chat.mjs'
import { effortLevels } from './effort.mjs'

const hosts = ['cloudcode-pa.googleapis.com', 'daily-cloudcode-pa.googleapis.com']
const maxBody = 32 * 1024 * 1024
const modelPrefix = 'custom-hrx-api-'
const slotBase = 1600
// M600..M648 were verified against the Windows agy 1.6.1 model descriptors.
const capacity = 49

export function validateOrigin(origin) {
  if (origin !== 'https://api.hugorix.com/v1') throw Error('Antigravity IDE cần mã thiết lập tại https://api.hugorix.com/v1.')
}

export function assignments(ids, previous = {}) {
  const map = { ...previous }
  const reserved = new Set(Object.values(map))
  if (reserved.size !== Object.keys(map).length || [...reserved].some(n => !Number.isInteger(n) || n < slotBase || n >= slotBase + capacity))
    throw Error('Dữ liệu gán model HRX không hợp lệ.')
  for (const id of ids) {
    if (Object.hasOwn(map, id)) continue
    let n = slotBase
    while (reserved.has(n)) n++
    if (n >= slotBase + capacity) throw Error('Hết vị trí model đã kiểm tra. Bản này hỗ trợ tối đa 49 model HRX.')
    map[id] = n
    reserved.add(n)
  }
  return map
}

const modelSlug = model => modelPrefix + createHash('sha256').update(model).digest('hex').slice(0, 16)

export function catalogRows(ids, slots) {
  return ids.map(model => {
    const slot = slots[model]
    const slug = modelSlug(model)
    return { model, slug, slot, symbol: 'MODEL_PLACEHOLDER_M' + (slot - 1000) }
  })
}

const normalize = v => String(v ?? '').replace(/^models\//, '')

// Keep old model identities, then allocate variants in rounds so one model
// cannot crowd the others out. '#' is excluded by the public model ID parser.
export function effortCatalog(ids, efforts, previous = {}) {
  const base = Object.fromEntries(Object.entries(previous).filter(([key]) => !key.includes('#')))
  const slots = assignments(ids, base)
  let free = capacity - Object.keys(slots).length
  const groups = ids.map(model => {
    const levels = ['medium','high','low','xhigh','max'].filter(e => efforts.get(model)?.includes(e))
    return { model, levels, keys: [model] }
  })
  for (let i = 1; free > 0 && i < effortLevels.length; i++) {
    for (const group of groups) {
      if (free && group.levels[i]) {
        group.keys.push(group.model + '#' + group.levels[i])
        free--
      }
    }
  }
  const keys = groups.flatMap(group => group.keys)
  const used = new Set(Object.values(slots))
  for (const key of keys) {
    if (key.includes('#') && Object.hasOwn(previous, key) && !used.has(previous[key])) {
      slots[key] = previous[key]
      used.add(previous[key])
    }
  }
  const assigned = assignments(keys, slots)
  const rows = groups.flatMap(({ model, keys, levels }) => {
    const variants = catalogRows(keys, assigned)
    if (keys.length === 1) return variants
    const group = modelSlug(model)
    return variants.map((row, i) => ({
      ...row, model, group, effort: levels[i], legacySlug: row.slug, slug: group + '-' + levels[i],
    }))
  })
  return { slots: assigned, rows }
}

const effortLabels = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max' }

function displayName(row) {
  const label = effortLabels[row.effort]
  return 'HRX · ' + row.model + (label ? ' (' + label + ')' : '')
}

function match(row, key) {
  return [row.slug, row.legacySlug, row.symbol, String(row.slot)].includes(normalize(key))
}

export function mergeCatalog(catalog, rows) {
  const key = ['models', 'availableModels', 'available_models'].find(k => catalog?.[k] && typeof catalog[k] === 'object')
  if (!key || !Object.keys(catalog[key]).length) throw Error('Chưa tải được danh sách Google.')
  const source = catalog[key]
  const taken = new Set()
  for (const [id, entry] of Object.entries(source)) {
    for (const item of [id, entry?.model, entry?.modelId, entry?.name]) if (item != null) taken.add(normalize(item))
  }
  const grouped = catalog.groupedModels
  const supportsGroups = grouped && typeof grouped === 'object' && !Array.isArray(grouped)
  const groups = new Map()
  const active = rows.filter(row => {
    if ([row.slug, row.legacySlug, row.symbol, String(row.slot)].some(id => taken.has(id))) return false
    if (!row.group) return true
    if (supportsGroups && Object.hasOwn(grouped, row.group)) return false
    if (!groups.has(row.group)) groups.set(row.group, [])
    const variants = groups.get(row.group)
    if (!supportsGroups && variants.length) return false
    variants.push(row)
    return true
  })
  const groupedModels = { ...grouped }
  if (supportsGroups) {
    for (const [id, variants] of groups) {
      if (variants.length < 2) continue
      groupedModels[id] = {
        displayName: displayName({ model: variants[0].model }),
        supportedThinkingLevels: effortLevels.filter(level => variants.some(row => row.effort === level))
          .map(level => ({ thinkingSuffix: level, thinkingDisplayName: effortLabels[level] })),
      }
    }
  }
  const added = active.map(row => ({
    displayName: displayName(row), model: row.symbol, recommended: true,
    ...(row.effort && { supportsThinking: true }),
    apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', modelProvider: 'MODEL_PROVIDER_GOOGLE',
    maxTokens: 128000, maxOutputTokens: 4096,
  }))
  const models = Array.isArray(source)
    ? [...source, ...added.map((e,i) => ({ ...e, name: 'models/' + active[i].slug, supportedGenerationMethods: ['generateContent'] }))]
    : { ...source, ...Object.fromEntries(added.map((e,i) => [active[i].slug, e])) }
  const ids = active.map(m => m.slug)
  let appended = false
  const sorts = (catalog.agentModelSorts ?? []).map(sort => {
    if (!Array.isArray(sort.groups)) return sort
    const groups = [...sort.groups]
    const last = groups.findLastIndex(g => Array.isArray(g.modelIds))
    if (last < 0) return sort
    groups[last] = { ...groups[last], modelIds: [...groups[last].modelIds, ...ids] }
    appended = true
    return { ...sort, groups }
  })
  if (!appended) sorts.push({ displayName: 'HRX', groups: [{ modelIds: ids }] })
  return { active, catalog: { ...catalog, [key]: models, agentModelSorts: sorts, ...(supportsGroups && { groupedModels }) } }
}

async function collect(stream, encoding = 'identity') {
  let size = 0
  const buffers = []
  for await (const chunk of stream) {
    size += chunk.length
    if (size > maxBody) throw Error('Quá giới hạn dữ liệu.')
    buffers.push(chunk)
  }
  const buf = Buffer.concat(buffers)
  if (!encoding || encoding === 'identity' || !buf.length) return buf
  const decode = new Map([['gzip', gunzipSync], ['br', brotliDecompressSync], ['deflate', inflateSync]]).get(encoding)
  if (!decode) throw Error('Kiểu nén không hỗ trợ.')
  return decode(buf, { maxOutputLength: maxBody })
}

function fail(res, status, message = 'Lỗi kết nối Antigravity.') {
  if (res.headersSent) return res.destroy()
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ error: { code: status, message } }))
}

// Only a fixed Google HTTPS destination receives the IDE's original authorization.
function googleRequest(hostname, method, path, source, body, signal) {
  if (!hosts.includes(hostname)) throw Error('Máy chủ không hợp lệ.')
  const headers = { 'accept-encoding': 'identity' }
  for (const key of ['authorization','content-type','accept','user-agent','accept-language','x-goog-api-client','x-goog-user-project','x-goog-api-key','x-goog-request-params','x-server-timeout','x-goog-fieldmask','x-client-data','x-goog-authuser','x-goog-request-reason','x-goog-quota-user','x-goog-api-version']) {
    if (source[key]) headers[key] = source[key]
  }
  if (method === 'POST') headers['content-length'] = body.length
  return new Promise((resolve, reject) => {
    const upstream = https.request({ hostname, port: 443, path, method, headers, signal, timeout: 120000 }, resolve)
    upstream.on('timeout', () => upstream.destroy())
    upstream.on('error', reject)
    upstream.end(body)
  })
}

export async function sendChat(settings, row, envelope, stream, signal, transport = fetch) {
  validateOrigin(settings.origin)
  const body = toChat(row.model, envelope, row.effort)
  const response = await transport(settings.origin + '/chat/completions', {
    method: 'POST', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + settings.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream, ...(stream && { stream_options: { include_usage: true } }) }),
  })
  return toAntigravity(response, row.slug, body.tools)
}

async function sendPackets(res, packets, stream) {
  const parts = []
  let last
  for await (const packet of packets) {
    if (stream) {
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' })
      if (!res.write('data: ' + JSON.stringify(packet) + '\n\n')) await once(res, 'drain', { signal: AbortSignal.timeout(15000) })
    } else {
      parts.push(...packet.response.candidates[0].content.parts)
      last = packet
    }
  }
  if (stream) return res.end()
  last.response.candidates[0].content.parts = parts
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(last))
}

export function createRelay({ settings, rows, prefix, note, native = googleRequest, transport = fetch }) {
  validateOrigin(settings.origin)
  let host = hosts[0], active = []
  const server = http.createServer(async (req, res) => {
    let phase = 'local'
    res.on('error', () => {})
    try {
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort || req.headers.origin || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'none')) return fail(res, 403)
      if (!req.url.startsWith(prefix + '/')) return fail(res, 403)
      const url = req.url.slice(prefix.length)
      if (!['POST', 'GET'].includes(req.method) || !/^\/v[0-9][A-Za-z0-9]*(?:[:/])[A-Za-z0-9_./:-]+(?:\?[^#]*)?$/.test(url) || url.includes('..')) return fail(res, 404)
      const endpoint = url.split('?')[0]
      const catalog = endpoint === '/v1internal:fetchAvailableModels'
      const account = endpoint === '/v1internal:loadCodeAssist'
      const gen = /^\/v1internal:(?:streamGenerateContent|generateContent|countTokens)$/.test(endpoint)
      phase = catalog ? 'catalog' : account ? 'setup' : gen ? 'google' : 'other'
      const controller = new AbortController()
      res.once('close', () => { if (!res.writableFinished) controller.abort() })
      const data = await collect(req, req.headers['content-encoding'])
      if (gen) {
        const envelope = JSON.parse(data)
        const keys = [envelope.model, envelope.modelId, envelope.model_id].filter(k => k != null)
        const found = rows.filter(row => keys.some(k => match(row, k)))
        if (found.length > 1) return fail(res, 400)
        if (found.length && active.includes(found[0])) {
          const row = found[0]
          phase = 'hrx'
          if (endpoint.endsWith(':countTokens')) {
            const approx = Math.ceil(Buffer.byteLength(JSON.stringify(envelope.request?.contents ?? [])) / 3)
            res.writeHead(200, { 'content-type': 'application/json' })
            return res.end(JSON.stringify({ totalTokens: approx }))
          }
          const stream = endpoint.includes('streamGenerateContent')
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(240000)])
          const packets = await sendChat(settings, row, envelope, stream, signal, transport)
          await sendPackets(res, packets, stream)
          note({ event: 'hrx', model: row.model, effort: row.effort })
          return
        }
        if (keys.some(k => normalize(k).startsWith(modelPrefix)) || found.length) return fail(res, 409, 'Model HRX không khả dụng. Hãy tải lại danh sách.')
      }
      const target = account || endpoint.endsWith(':onboardUser') ? hosts[0] : host
      const upstream = await native(target, req.method, url, req.headers, data, controller.signal)
      const status = upstream.statusCode
      const encoding = upstream.headers['content-encoding']
      const headers = { 'content-type': upstream.headers['content-type'] || 'application/json', 'cache-control': 'no-store' }
      for (const k of ['retry-after','www-authenticate','x-goog-request-id']) if (upstream.headers[k]) headers[k] = upstream.headers[k]
      if ((!catalog && !account) || status !== 200) {
        if (encoding) headers['content-encoding'] = encoding
        if (gen || status >= 400) note({ event: phase, status })
        res.writeHead(status, headers)
        return await pipeline(upstream, res)
      }
      const raw = await collect(upstream, encoding)
      let out = raw
      try {
        const value = JSON.parse(raw)
        if (account) {
          const tier = value.paidTier ?? value.paid_tier
          host = (tier?.usesGcpTos ?? tier?.uses_gcp_tos) === true ? hosts[0] : hosts[1]
        } else {
          const merged = mergeCatalog(value, rows)
          active = merged.active
          out = Buffer.from(JSON.stringify(merged.catalog))
          note({ event: 'catalog', added: active.length, models: new Set(active.map(row => row.model)).size })
        }
      } catch {
        if (catalog) active = []
        note({ event: 'unchanged', phase })
      }
      res.writeHead(status, headers)
      res.end(out)
    } catch (e) {
      if (res.destroyed) return
      const status = phase === 'hrx' && /^HRX trả HTTP \d{3}$/.test(e.message) ? Number(e.message.slice(-3)) : 502
      note({ event: 'error', phase, status })
      fail(res, status, phase === 'hrx' ? 'HRX API không hoàn tất phản hồi. HTTP ' + status : undefined)
    }
  })
  server.on('clientError', (_, socket) => socket.destroy())
  return server
}

export async function installInfo() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) throw Error('Tích hợp Antigravity IDE hiện hỗ trợ Windows.')
  const locations = [join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity IDE')]
  if (process.env.ProgramFiles) locations.push(join(process.env.ProgramFiles, 'Antigravity IDE'))
  for (const location of locations) {
    let product
    try { product = JSON.parse(await readFile(join(location, 'resources', 'app', 'product.json'), 'utf8')) }
    catch (e) { if (e.code === 'ENOENT') continue; throw e }
    if (product.nameLong !== 'Antigravity IDE' || !/^2\.(6|7|8|9|10)\.\d+$/.test(product.ideVersion))
      throw Error('Chưa xác nhận cấu trúc bản Antigravity IDE này.')
    const extension = await readFile(join(location,'resources','app','extensions','agy','vscode','extension.js'), 'utf8')
    if (!extension.includes('ANTIGRAVITY_VSCODE_HOST') || !extension.includes('--hub')) throw Error('Không tìm thấy trình chạy agy trong IDE.')
    return { ide: join(location, 'Antigravity IDE.exe'), version: product.ideVersion, runtime: join(homedir(), '.gemini', 'bin', 'agy.exe') }
  }
  throw Error('Không tìm thấy Antigravity IDE. Cài và mở IDE một lần trước khi chạy HRX.')
}

export async function launchIDE(settings, rows) {
  validateOrigin(settings.origin)
  const info = await installInfo()
  const root = join(process.env.LOCALAPPDATA, 'HRX-Antigravity')
  const note = event => {
    if (event.event === 'catalog') console.log('Đã thêm ' + event.models + ' model HRX vào Antigravity (' + event.added + ' lựa chọn).')
    if (event.event === 'hrx') console.log(displayName(event) + ' · Đã nhận phản hồi.')
    if (event.event === 'error' || event.event === 'unchanged') console.error('Không thể hoàn tất ' + event.phase + (event.status ? ' (HTTP ' + event.status + ')' : '') + '.')
  }
  const home = join(root, 'home')
  const profile = join(root, 'profile')
  const ext = join(root, 'extensions')
  const runtime = join(home, '.gemini', 'bin', 'agy.exe')
  const temp = join(root, 'temp')
  const cwd = join(root, 'workspace')
  const filename = join(profile, 'User', 'settings.json')
  const env = { ...process.env, HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp,
    APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'), NO_PROXY: '127.0.0.1,localhost' }
  for (const key of Object.keys(env)) if (/^(AGY_LLM_GATEWAY_|VSCODE_|CI$|ELECTRON_RUN_AS_NODE$|HRX_API_KEY$)/i.test(key)) delete env[key]
  for (const dir of [join(home, '.gemini', 'bin'), cwd, temp, env.APPDATA, env.LOCALAPPDATA, ext, join(profile, 'User')])
    await mkdir(dir, { recursive: true, mode: 0o700 })
  try { await copyFile(info.runtime, runtime, constants.COPYFILE_EXCL) }
  catch (e) { if (e.code !== 'EEXIST') throw Error('Hãy mở Antigravity IDE một lần để cài agy rồi chạy lại.') }
  const prefix = '/hrx-' + randomUUID()
  const server = createRelay({ settings, rows, prefix, note })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let before, after
  try {
    env.CLOUD_CODE_URL = 'http://127.0.0.1:' + server.address().port + prefix
    try { before = await readFile(filename, 'utf8') }
    catch (e) { if (e.code !== 'ENOENT') throw e }
    const source = before ?? JSON.stringify({
      'window.title': 'HRX API - Antigravity IDE',
      'window.restoreWindows': 'none', 'workbench.startupEditor': 'none',
      'workbench.colorCustomizations': { 'statusBar.background': '#6241B6', 'statusBar.noFolderBackground': '#6241B6' },
    }, null, 2)
    const errors = []
    const prefs = parse(source, errors, { allowTrailingComma: true })
    const field = 'jetski.cloudCodeUrl'
    if (errors.length || !prefs || (prefs[field] && !/^http:\/\/127\.0\.0\.1:\d+\/hrx-[0-9a-f-]{36}$/.test(prefs[field])))
      throw Error('Hồ sơ Antigravity của HRX có cấu hình khác. Hãy kiểm tra settings.json trong ' + profile)
    after = applyEdits(source, modify(source, [field], env.CLOUD_CODE_URL, {}))
    await writeFile(filename, after, { mode: 0o600 })
    const child = spawn(info.ide, ['--user-data-dir=' + profile, '--extensions-dir=' + ext, '--new-window', '--skip-welcome', '--skip-release-notes'], { env, cwd, stdio: 'ignore', windowsHide: false })
    console.log('Antigravity IDE ' + info.version + ' · Giữ Terminal mở. Đăng nhập Google trong cửa sổ riêng rồi chọn model HRX.')
    const [code] = await once(child, 'exit')
    if (code) throw Error('Antigravity IDE kết thúc với mã ' + code)
  } finally {
    server.close()
    server.closeAllConnections()
    if (after) {
      const current = await readFile(filename, 'utf8').catch(() => null)
      if (current === after && before === undefined) await unlink(filename)
      else if (current) {
        const errors = []
        const prefs = parse(current, errors, { allowTrailingComma: true })
        const field = 'jetski.cloudCodeUrl'
        if (!errors.length && prefs?.[field] === env.CLOUD_CODE_URL) {
          const clean = applyEdits(current, modify(current, [field], undefined, {}))
          await writeFile(filename, clean, { mode: 0o600 })
        }
      }
    }
  }
}
