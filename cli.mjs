#!/usr/bin/env node
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { homedir } from 'node:os'
import { join, dirname, delimiter, resolve, isAbsolute } from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { access, constants, mkdir, open, readFile, rename, unlink, stat } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { parse } from 'smol-toml'
import { configure, delivery, restore } from './config.mjs'
import { apiKeySetup, apiKeyCatalog, fetchCodexManifest, codexLocalCatalog } from './api-key.mjs'
import { clients, chatClients, switchClients, selectedModels, launcherClients, clientFile, clientLaunch, clientModels, clientConfig, restoreClientConfig, legacyOmpConfig, requireAntigravityHttps } from './clients.mjs'
import { getUpdateNotice, updateCli } from './update.mjs'
import { effortLevels, effortOrigin } from './effort.mjs'

const dir = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))
let arg = process.argv[2]
const { version } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))
if (arg === '--version' || arg === '-v') {
  console.log(version)
  process.exit(0)
}
if (arg === 'update') {
  try {
    await updateCli()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
  process.exit()
}
let hideInput = false
const output = new Writable({ write(chunk, encoding, done) { if (hideInput) done(); else stdout.write(chunk, encoding, done) } })
const rl = createInterface({ input: stdin, output, terminal: Boolean(stdin.isTTY && stdout.isTTY), historySize: 0 })
const runnable = [...launcherClients, 'antigravity']
let target = clients.includes(process.argv[3]) ? process.argv[3] : 'codex'
const modelArg = arg === 'model' ? process.argv[4] : undefined
let urlArg = ['model', 'effort'].includes(arg) ? undefined : process.argv[clients.includes(process.argv[3]) ? 4 : 3]
if (!arg) {
  console.log('HRX CLI ' + version + ' · https://api.hugorix.com')
  const actions = ['setup', 'setup', 'activate', 'status', 'repair', 'restore', 'run', 'model', 'effort']
  console.log('1. Dán mã thiết lập từ trang Khóa API\n2. Dùng khóa API của api.hugorix.com\n3. Kích hoạt gói HRX\n4. Xem trạng thái\n5. Sửa kết nối\n6. Khôi phục cấu hình\n7. Mở ứng dụng\n8. Đổi model\n9. Mức suy luận · Thinking effort\n0. Thoát')
  const choice = (await rl.question('Chọn thao tác [1]: ')).trim() || '1'
  if (choice === '0') process.exit(0)
  if (!/^[1-9]$/.test(choice)) {
    console.error('Chọn một số từ 0 đến 9.')
    process.exit(1)
  }
  arg = actions[Number(choice) - 1]
  if (choice === '2') urlArg = 'https://api.hugorix.com/v1'
  const available = arg === 'model' ? switchClients : arg === 'run' ? runnable : clients.filter(id => {
    if (arg === 'effort') return !['codex-ws', 'cursor', 'antigravity'].includes(id)
    if (arg === 'activate') return !['codex-ws', 'gemini', 'antigravity'].includes(id)
    if (arg !== 'setup') return !['cursor', 'codex-ws'].includes(id)
    return true
  })
  console.log(available.map((id, index) => (index + 1) + '. ' + id).join('\n'))
  const answer = (await rl.question('Chọn số hoặc nhập tên ứng dụng [1]: ')).trim().toLowerCase() || '1'
  target = /^\d+$/.test(answer) ? available[Number(answer) - 1] : answer
  if (!available.includes(target)) {
    console.error('Ứng dụng không có trong danh sách.')
    process.exit(1)
  }
}
const external = !['codex', 'codex-ws'].includes(target)
const path = external ? await clientFile(target) : join(dir, 'config.toml')
const scope = target === 'antigravity' ? [target] : external ? [target, createHash('sha256').update(resolve(path || target)).digest('hex').slice(0, 16)] : []
const dataDir = join(dir, 'hrx', ...scope),
  statePath = join(dataDir, 'state.json')
if (['-h', '--help'].includes(arg)) {
  console.log('HRX CLI · https://api.hugorix.com\nhrx mở menu. hrx update cài bản mới nhất từ npm.')
  console.log(
    'hrx setup [ứng dụng] [URL]\nhrx activate|status|repair|restore [ứng dụng]\nhrx --version\nỨng dụng: ' + clients.join(', ') + '\nsetup dùng khóa API thường. activate dùng mã gói HRX.',
  )
  console.log('hrx run <ứng dụng> để mở ' + runnable.join(', ') + '. Cline dùng bản CLI 3. Roo Code cần nhập tệp HRX.json.')
  console.log('hrx model <ứng dụng> [model-id] để đổi model đã thiết lập cho ' + switchClients.join(', ') + '.')
  console.log('hrx effort <ứng dụng> [auto|low|medium|high|xhigh|max] để mở menu hoặc đổi mức suy luận mặc định. Cursor và Antigravity IDE dùng menu kết nối riêng.')
  console.log('Antigravity IDE trên Windows dùng hrx setup antigravity rồi hrx run antigravity. Antigravity App dùng antigravity-app.')
  process.exit(0)
}
const read = async (file, fallback) => {
  try {
    return await readFile(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw e
  }
}
const state = async () => JSON.parse(await read(statePath, 'null'))
async function atomic(file, content) {
  const temp = join(dirname(file), '.hrx-' + randomUUID())
  const f = await open(temp, 'wx', 0o600)
  try {
    await f.writeFile(content)
    await f.sync()
  } finally {
    await f.close()
  }
  try {
    await rename(temp, file)
  } finally {
    await unlink(temp).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  }
}
async function api(origin, endpoint, key) {
  const res = await fetch(origin + '/api/v1/hrx/' + endpoint, {
    method: endpoint === 'activate' ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + key },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  const body = await res.json()
  if (!res.ok || body.code !== 0) throw Error(body.message || 'HTTP ' + res.status)
  return body.data
}
function show(s) {
  const labels = {
    active: 'Đang dùng',
    expired: 'Hết giờ',
    exhausted: 'Hết token',
    revoked: 'Đã thu hồi',
    pending: 'Chờ kích hoạt',
  }
  console.log(s.name + ' · ' + s.model + ' · ' + (labels[s.state] ?? s.state))
  if (s.expires_at) {
    const end = new Date(s.expires_at)
    console.log(
      'Hết hạn: ' +
        end.toLocaleString('vi-VN', { timeZoneName: 'short' }) +
        ' · Còn ' +
        Math.max(0, Math.ceil((end - Date.now()) / 60000)) +
        ' phút',
    )
  }
  if (s.token_limit)
    console.log(
      'Token khả dụng: ' +
        s.tokens_available.toLocaleString('vi-VN') +
        ' / ' +
        s.token_limit.toLocaleString('vi-VN'),
    )
}
async function codexAvailable() {
  const win = process.platform === 'win32'
  const paths = (process.env.PATH || '')
    .split(delimiter)
    .flatMap((p) => (win ? ['codex.exe', 'codex.cmd'] : ['codex']).map((n) => join(p, n)))
  if (win && process.env.LOCALAPPDATA)
    paths.push(join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'))
  if (process.platform === 'darwin')
    paths.push('/Applications/Codex.app', join(homedir(), 'Applications', 'Codex.app'))
  for (const p of paths) {
    try {
      await access(p)
      return true
    } catch {}
  }
  try {
    await stat(join(dir, 'config.toml'))
    return true
  } catch {
    return false
  }
}
async function install(old) {
  if (!(await codexAvailable())) throw Error('Cài hoặc mở Codex trước, sau đó chạy lại lệnh.')
  await access(dir, constants.W_OK)
  const existing = await read(path, null)
  const base = old ? restore(existing ?? '', old.patch) : (existing ?? '')
  // Preflight the exact merge and ensure both config and backup can be written before the clock starts.
  configure(base, 'https://preflight.invalid', 'preflight', 'placeholder', undefined, join(dataDir, 'preflight.json'))
  const probe = join(dir, '.hrx-check-' + randomUUID())
  const f = await open(probe, 'wx', 0o600)
  await f.close()
  await unlink(probe)
  const { origin, code } = delivery(await rl.question('Dán mã kích hoạt rồi nhấn Enter: '))
  if (
    (await rl.question('Yêu cầu Codex sẽ được gửi qua ' + origin + '. Kích hoạt gói bây giờ? [y/N] ')) !== 'y'
  )
    return
  const v = await api(origin, 'activate', code)
  show(v)
  if (v.state !== 'active') return
  try {
    await savePassConfiguration(existing, base, old, origin, v.credential, v)
  } catch (e) {
    throw Error('Gói đã kích hoạt. Nhập lại cùng mã để hoàn tất cấu hình. ' + e.message)
  }
  console.log('Đã cấu hình. Đóng rồi mở lại Codex.')
}
async function savePassConfiguration(existing, base, old, origin, key, { model, models }) {
  // Use the installed client's native model metadata when available, including on older HRX gateways.
  const ids = [...new Set([model, ...(Array.isArray(models) ? models : [])])]
  let cached
  try { cached = JSON.parse(await read(join(dir, 'models_cache.json'), 'null')) } catch (e) {
    if (!(e instanceof SyntaxError)) throw e
  }
  const local = Array.isArray(cached?.models) ? cached.models : []
  let remote = []
  if (ids.some(id => !local.some(m => m.slug === id))) {
    const { manifest } = await fetchCodexManifest({ origin: origin + '/api/v1/hrx/v1', key })
    if (Array.isArray(manifest?.models)) remote = manifest.models
  }
  const entries = ids.map(id => {
    const descriptor = local.find(m => m.slug === id) ?? remote.find(m => m.slug === id)
    if (!descriptor) throw Error('Không tìm thấy model ' + id + ' trong danh mục Codex. Kiểm tra phiên bản gateway HRX.')
    const label = (descriptor.display_name || id)
      .replace(/^gpt-(\d+(?:\.\d+)*)(?:-([a-z]+))?$/i, (_, version, family) =>
        'GPT-' + version + (family ? ' ' + family[0].toUpperCase() + family.slice(1).toLowerCase() : ''))
    return { ...descriptor, display_name: 'HRX API ' + label, visibility: 'list', supported_in_api: true, upgrade: null }
  })
  await saveConfiguration(existing, base, old, { origin, key, model }, { text: JSON.stringify({ models: entries }) })
}
async function saveConfiguration(existing, base, old, settings, catalog) {
  const options = settings.kind === 'api-key' ? { ...settings, effort: catalog.effort } : undefined
  const legacy = codexLocalCatalog(catalog.text, await installedCodexVersion())
  const text = legacy ?? catalog.text
  let catalogPath
  if (legacy || !options || settings.localCatalog || Buffer.byteLength(text) > 1024 * 1024 || parse(base).model_catalog_json) {
    const hash = createHash('sha256').update(text).digest('hex')
    catalogPath = join(dataDir, 'models-' + hash + '.json')
    await atomic(catalogPath, text)
  }
  const result = configure(base, settings.origin, settings.model, settings.key, options, catalogPath)
  const backup = join(dataDir, 'config-' + randomUUID() + '.toml')
  if (existing !== null && !old) await atomic(backup, base)
  // Staging the old/new document lets a second invocation safely finish an interrupted two-file update.
  const next = {
    ...settings,
    patch: result.patch,
    created: old?.created ?? existing === null,
  }
  await persist(existing, result.text, next)
}
async function setupRegularKey(old) {
  const url = urlArg
  const input = await rl.question(url ? 'Dán khóa API rồi nhấn Enter: ' : 'Dán mã thiết lập từ trang Khóa API rồi nhấn Enter: ')
  const settings = apiKeySetup(input, url)
  if (url && chatClients.includes(target)) settings.models = 'all'
  if (settings.client && settings.client !== target) throw Error('Mã thiết lập dành cho ' + settings.client + '. Sao chép lệnh và mã từ cùng một tab.')
  if (target === 'codex-ws') settings.websocket = true
  if (target === 'antigravity-app') requireAntigravityHttps(settings.origin)
  if ((await rl.question('Dùng khóa API tại ' + settings.origin + '? [y/N] ')) !== 'y') return
  if (external) return saveClient(old, settings)
  const existing = await read(path, null)
  const base = old ? restore(existing ?? '', old.patch) : (existing ?? '')
  const catalog = await apiKeyCatalog(settings)
  await saveConfiguration(existing, base, old, { ...settings, model: catalog.model }, catalog)
  console.log('Đã cấu hình khóa API · ' + catalog.model + '. Mở lại Codex.')
}
async function pickModel(ids, fallback) {
  ids.forEach((id, i) => console.log((i + 1) + '. ' + id))
  const answer = (await rl.question('Chọn số model, hoặc Enter để dùng ' + fallback + ': ')).trim()
  if (!answer) return fallback
  if (!/^[1-9]\d*$/.test(answer) || !ids[Number(answer) - 1]) throw Error('Số model không hợp lệ.')
  return ids[Number(answer) - 1]
}

async function pickEffort(model, supported, current) {
  const labels = { auto: 'Theo ứng dụng', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max' }
  const choices = ['auto', ...effortLevels.filter(level => supported?.includes(level))]
  if (choices.length === 1 && !current) throw Error('Không có mức suy luận khả dụng cho ' + model + '.')
  console.log(model + ' · Thinking effort')
  choices.forEach((level, i) => console.log(i + '. ' + labels[level] + (level === (current || 'auto') ? ' ✓' : '')))
  const answer = (await rl.question('Chọn mức hoặc Enter để giữ nguyên: ')).trim().toLowerCase()
  if (!answer) return
  const level = /^\d$/.test(answer) ? choices[Number(answer)] : answer
  if (!choices.includes(level)) throw Error('Mức suy luận không được hỗ trợ cho ' + model + '.')
  return level
}

async function saveClient(old, settings, action = 'setup') {
  if (target === 'cursor' && settings.kind === 'api-key' && !settings.cursorAliases) {
    if (!settings.origin.endsWith('/cursor/v1')) settings = { ...settings, origin: settings.origin.replace(/\/v1$/, '/cursor/v1') }
  }
  const efforts = settings.kind === 'api-key' && (action === 'effort' || ['opencode','omp','pi','kilo','claude'].includes(target)) ? new Map() : undefined
  const ids = await clientModels(settings, target, efforts)
  if (action === 'effort') {
    if (!ids.includes(settings.model)) throw Error('Model đã chọn không còn trong danh mục của khóa.')
    const level = process.argv[4] ?? await pickEffort(settings.model, efforts.get(settings.model), settings.preferredEffort)
    if (!level) return
    settings = { ...settings, preferredEffort: level === 'auto' ? undefined : level }
    if (level !== 'auto' && !efforts.get(settings.model)?.includes(level))
      throw Error('Mức suy luận không được hỗ trợ cho ' + settings.model + '.')
    settings = { ...settings, origin: effortOrigin(settings.origin, settings.preferredEffort) }
  }
  const selectedClient = target === 'antigravity-app' || chatClients.includes(target)
  if ((selectedClient || settings.claudeModels) && settings.model && !ids.includes(settings.model) &&
      !(action !== 'setup' && settings.models === 'all')) throw Error('Model đã chọn không còn trong danh mục của khóa. Chọn lại model trong HRX.')
  let model = ids.includes(settings.model) ? settings.model : ids[0]
  if (action === 'model') {
    const options = selectedModels(target, { ...settings, model }, ids)
    if (modelArg && !options.includes(modelArg)) throw Error('Model không nằm trong danh sách đã chọn cho ' + target + '.')
    model = modelArg || await pickModel(options, model)
  } else if (action !== 'effort' && ids.length > 1 && !settings.claudeModels && !settings.models && (['claude', 'cursor', 'gemini'].includes(target) || (selectedClient && !settings.model))) {
    model = await pickModel(ids, model)
  }
  if (target === 'cursor') {
    console.log('Cursor Settings → Models → OpenAI API Key\n' + settings.key + '\nOverride OpenAI Base URL\n' + settings.origin + '\nAdd Custom Model\n' + model)
    return
  }
  const current = await read(path, null)
  const original = old ? restoreClientConfig(target, old, current) : current
  const source = original ?? (target === 'omp' ? await legacyOmpConfig(path) : '')
  const written = clientConfig(target, path, source, { ...settings, model }, ids, efforts)
  await persist(current, written, { ...settings, model, original, written })
  if (['pi','omp'].includes(target) && settings.preferredEffort) {
    console.log('Mở với mức đã chọn: ' + target + ' --model hrx/' + model + ' --thinking ' + settings.preferredEffort)
    console.log('Nếu mở trực tiếp, mức đang chọn trong ứng dụng được ưu tiên.')
    if (action === 'effort') return
  }
  if (action === 'effort') return console.log('Mức suy luận mặc định của ' + target + ' · ' + (settings.preferredEffort || 'auto') + '. Mở lại ứng dụng để áp dụng.')
  if (settings.models && chatClients.includes(target)) {
    const count = selectedModels(target, { ...settings, model }, ids).length
    if (switchClients.includes(target)) {
      console.log('Đang dùng ' + model + '. HRX có ' + count + ' model. Để đổi, chạy hrx model ' + target + '.')
    } else console.log('Đã cấu hình ' + count + ' model HRX. Ưu tiên ' + model + '.')
  }
  if (launcherClients.includes(target)) {
    console.log('Đã lưu kết nối. Để mở ứng dụng, chạy: hrx run ' + target)
    return
  }
  if (target === 'roo') {
    console.log('Trong Roo Code, chọn Settings → Import rồi mở tệp ' + path + '. Tệp chứa khóa API, hãy giữ riêng.')
    return
  }
  console.log('Đã cấu hình ' + target + ' tại ' + path + (['opencode', 'omp', 'grok'].includes(target) ? '. Chọn hrx/' + model + ' trong danh sách model.' : '. Mở lại ứng dụng.'))
}

async function activateClient(old) {
  if (target === 'gemini' || target === 'codex-ws') throw Error('Cổng gói dùng Responses, Chat Completions và Messages. Chọn ứng dụng tương thích.')
  if (path) {
    const current = await read(path, null)
    const original = old ? restoreClientConfig(target, old, current) : current
    clientConfig(target, path, original ?? (target === 'omp' ? await legacyOmpConfig(path) : ''), { key: 'preview', origin: 'https://example.invalid/v1', model: 'preview', wire: 'responses' }, ['preview'])
    await access(dirname(path), constants.W_OK)
  }
  const { origin, code } = delivery(await rl.question('Dán mã kích hoạt rồi nhấn Enter: '))
  if ((await rl.question('Kích hoạt gói tại ' + origin + ' cho ' + target + '? [y/N] ')) !== 'y') return
  if (target === 'antigravity-app') requireAntigravityHttps(origin)
  const result = await api(origin, 'activate', code)
  show(result)
  if (result.state === 'active') await saveClient(old, { kind: 'pass', passOrigin: origin, origin: origin + '/api/v1/hrx/v1', key: result.credential, model: result.model, wire: 'responses' })
}
const journal = join(dataDir, 'pending.json')
async function recover() {
  const p = JSON.parse(await read(journal, 'null'))
  if (!p) return
  const current = await read(path, null)
  if (current !== p.before && current !== p.after)
    throw Error('Cấu hình đã đổi trong lúc cập nhật. Giữ bản hiện tại và đối chiếu ' + journal)
  if (current !== p.after) {
    if (p.after === null) {
      await unlink(path)
    } else await atomic(path, p.after)
  }
  if (p.next) await atomic(statePath, JSON.stringify(p.next))
  else
    await unlink(statePath).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  await unlink(journal)
}
async function persist(before, after, next) {
  await atomic(journal, JSON.stringify({ before, after, next }))
  await recover()
}

async function findExecutable(command) {
  const executable = process.platform === 'win32' ? command + '.exe' : command
  // Do not let a same-named executable in the project directory receive the API key.
  for (const folder of (process.env.PATH || '').split(delimiter)) {
    if (!isAbsolute(folder) || resolve(folder) === process.cwd()) continue
    const bin = join(folder, executable)
    try { await access(bin, constants.X_OK) } catch { continue }
    return bin
  }
}

async function installedCodexVersion() {
  if (process.platform !== 'win32') return
  const bin = await findExecutable('codex')
  if (!bin) return
  try {
    const { stdout } = await promisify(execFile)(bin, ['--version'], { windowsHide: true, timeout: 3000 })
    return /^codex-cli (\d+\.\d+\.\d+)$/.exec(stdout.trim())?.[1]
  } catch { return }
}

async function launch(profile) {
  const { command, args, env, cwd } = profile
  const bin = await findExecutable(command)
  if (bin) {
    if (target === 'webui') console.log('Mở http://127.0.0.1:8787 khi máy chủ sẵn sàng.')
    return new Promise((resolveExit, reject) => {
      const child = spawn(bin, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit', shell: false })
      child.once('error', reject)
      child.once('exit', (code, signal) => {
        process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1)
        resolveExit()
      })
    })
  }
  throw Error('Không tìm thấy ' + command + ' trong PATH. Cài ứng dụng rồi mở lại terminal.')
}

async function antigravity(v) {
  const { effortCatalog, validateOrigin, launchIDE, installInfo } = await import('./antigravity.mjs')
  if (arg === 'activate') throw Error('Antigravity IDE dùng khóa API thường. Chạy hrx setup antigravity.')
  if (!['setup', 'run', 'status', 'repair', 'restore'].includes(arg)) throw Error('Xem hrx --help')
  if (arg === 'restore') {
    if (v) await unlink(statePath)
    console.log('Đã gỡ khóa HRX cho Antigravity IDE. Hồ sơ riêng và lịch sử Google vẫn nằm trên máy.')
    return
  }
  if (arg !== 'setup' && !v) throw Error('Chạy hrx setup antigravity trước.')
  let settings = v
  if (arg === 'setup') {
    if (urlArg) validateOrigin(urlArg.replace(/\/$/, '').replace(/\/v1$/, '') + '/v1')
    stdout.write('Dán mã thiết lập hoặc khóa API của api.hugorix.com rồi nhấn Enter (ẩn khi nhập): ')
    let input
    hideInput = true
    try { input = (await rl.question('')).trim() }
    finally { hideInput = false; stdout.write('\n') }
    const parsed = apiKeySetup(input, input.startsWith('hrxapi1.') ? undefined : 'https://api.hugorix.com/v1')
    validateOrigin(parsed.origin)
    settings = { kind: 'api-key', origin: parsed.origin, key: parsed.key, model: parsed.model }
    console.log('HRX mở hồ sơ IDE riêng. Cloud Code đi qua máy chủ cục bộ tới Google. Khi chọn HRX, nội dung và ngữ cảnh chat được gửi tới ' + settings.origin + '.')
    if ((await rl.question('Lưu khóa trên máy và dùng kết nối này? [y/N] ')).trim().toLowerCase() !== 'y') return
  }
  validateOrigin(settings.origin)
  if (arg !== 'status') await installInfo()
  const efforts = new Map()
  const ids = await clientModels(settings, target, efforts)
  const model = ids.includes(settings.model) ? settings.model : ids[0]
  const ordered = [model, ...ids.filter(id => id !== model)]
  const { slots, rows } = effortCatalog(ordered, efforts, v?.slots)
  if (arg === 'status') return console.log(settings.origin + ' · ' + ids.length + ' model HRX · ' + model)
  const next = { ...settings, model, slots }
  if (JSON.stringify(next) !== JSON.stringify(v)) await atomic(statePath, JSON.stringify(next))
  if (arg === 'run') {
    rl.close()
    await launchIDE(next, rows)
    return
  }
  console.log('Đã kết nối ' + ids.length + ' model HRX. Chạy hrx run antigravity để mở IDE.')
}

async function run() {
  if (arg === 'effort') {
    if (process.argv.length > 5 || (process.argv[2] && !clients.includes(process.argv[3])) || ['antigravity', 'cursor'].includes(target) ||
        (process.argv[4] !== undefined && !['auto', ...effortLevels].includes(process.argv[4]))) throw Error('Dùng hrx effort <ứng dụng> [auto|low|medium|high|xhigh|max]. Cursor và Antigravity IDE dùng menu kết nối riêng.')
  } else if (arg === 'model') {
    if (!switchClients.includes(target) || process.argv.length > 5) throw Error('Dùng hrx model <ứng dụng> [model-id] với ' + switchClients.join(', ') + '.')
  } else if (urlArg && (arg !== 'setup' || !/^https?:\/\//i.test(urlArg))) throw Error('Ứng dụng hoặc URL không hợp lệ. Xem hrx --help.')
  if (arg === 'run' && !runnable.includes(target)) throw Error('Dùng run với ' + runnable.join(', ') + '.')
  if (external && path) await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  const lock = join(dataDir, 'cli.lock')
  let f
  try {
    f = await open(lock, 'wx', 0o600)
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    const pid = Number(await read(lock, '0'))
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0)
      } catch (err) {
        if (err.code === 'ESRCH') {
          await unlink(lock)
          return run()
        }
      }
    }
    throw Error('Một lệnh cấu hình HRX khác đang chạy.')
  }
  try {
    await f.writeFile(String(process.pid))
    await f.close()
    if (path) await recover()
    const v = await state()
    const cmd = arg
    if (target === 'antigravity') return await antigravity(v)
    if (cmd === 'activate') return external || target === 'codex-ws' ? await activateClient(v) : await install(v)
    if (cmd === 'setup') return await setupRegularKey(v)
    if (target === 'cursor') throw Error('Quản lý khóa trong Cursor Settings → Models. Tắt Override OpenAI Base URL để dùng lại kết nối mặc định.')
    if (!v) throw Error('Chưa có cấu hình HRX cho ứng dụng này.')
    if (cmd === 'effort') {
      if (v.kind !== 'api-key') throw Error('Đổi mức suy luận dành cho khóa API thường.')
      if (external) return await saveClient(v, v, 'effort')
      const catalog = await apiKeyCatalog({ ...v, preferredEffort: undefined })
      if (catalog.model !== v.model) throw Error('Model đã chọn không còn trong danh mục của khóa.')
      const level = process.argv[4] ?? await pickEffort(v.model, catalog.levels, v.preferredEffort)
      if (!level) return
      if (level !== 'auto' && !catalog.levels.includes(level)) throw Error('Mức suy luận không được hỗ trợ cho ' + v.model + '.')
      const next = { ...v, preferredEffort: level === 'auto' ? undefined : level }
      const current = await read(path, null)
      await saveConfiguration(current, restore(current ?? '', v.patch), v, next, { ...catalog, effort: next.preferredEffort || catalog.effort })
      console.log('Mức suy luận mặc định của ' + target + ' · ' + level + '. Mở lại ứng dụng để áp dụng.')
      return
    }
    if (external) {
      if (cmd === 'run') {
        if ((await read(path, null)) !== v.written) throw Error('Cấu hình đã thay đổi. Kiểm tra tệp ' + path)
        return clientLaunch(target, path, v)
      }
      if (cmd === 'restore') {
        const current = await read(path, null)
        await persist(current, restoreClientConfig(target, v, current), null)
        console.log(target === 'roo' ? 'Đã gỡ tệp nhập. Xóa hồ sơ HRX đã nhập trong Roo Code nếu cần.' : 'Đã khôi phục cấu hình ' + target + '.')
        return
      }
      if (cmd === 'model') {
        if (v.kind !== 'api-key') throw Error('Gói HRX chỉ dùng model của đơn.')
        // Explicitly switching an older single-model setup reuses its existing gateway key.
        return await saveClient(v, { ...v, models: v.models ?? 'all' }, 'model')
      }
      if (cmd === 'repair') return await saveClient(v, v, 'repair')
      if (cmd === 'status' && v.kind === 'pass') return show(await api(v.passOrigin, 'status', v.key))
      if (cmd === 'status') {
        const ids = await clientModels(v, target)
        return console.log(v.origin + ' · ' + ids.length + ' model khả dụng · ' + v.model)
      }
      throw Error('Xem hrx --help')
    }
    if (cmd === 'status') {
      if (v.kind === 'api-key') {
        const catalog = await apiKeyCatalog(v)
        console.log(v.origin + ' · ' + catalog.count + ' model khả dụng · Model đã cấu hình: ' + v.model)
        return
      }
      return show(await api(v.origin, 'status', v.key))
    }
    const current = await read(path, null),
      base = restore(current ?? '', v.patch)
    if (cmd === 'restore') {
      await persist(current, v.created && base === '' ? null : base, null)
      console.log('Đã khôi phục cấu hình.')
      return
    }
    if (cmd === 'repair') {
      if (v.kind === 'api-key') {
        const catalog = await apiKeyCatalog(v)
        await saveConfiguration(current, base, v, { ...v, model: catalog.model }, catalog)
        console.log('Đã sửa kết nối khóa API · ' + catalog.model + '. Mở lại Codex.')
        return
      }
      const info = await api(v.origin, 'status', v.key)
      show(info)
      if (info.state !== 'active') return
      await savePassConfiguration(current, base, v, v.origin, v.key, info)
      console.log('Đã sửa kết nối. Mở lại Codex.')
      return
    }
    throw Error('Xem lệnh bằng hrx --help')
  } finally {
    await unlink(lock)
  }
}
const interactive = stdin.isTTY && stdout.isTTY && process.stderr.isTTY
const updateNotice = interactive && !process.env.CI && !('NO_UPDATE_NOTIFIER' in process.env)
  ? getUpdateNotice(version)
  : undefined
try {
  const profile = await run()
  if (arg === 'run' && profile) {
    rl.close()
    await launch(profile)
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
} finally {
  rl.close()
  const notice = await updateNotice
  if (notice) console.error(notice)
}
