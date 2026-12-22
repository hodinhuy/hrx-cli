import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'smol-toml'

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
test('Antigravity accepts the HRX Codex setup format, rejects foreign URLs and can cancel without storing a key', async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-ide-menu-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const code = baseUrl => 'hrxapi1.' + Buffer.from(JSON.stringify({ client:'codex', baseUrl, apiKey:'demo-secret-key', model:'gpt-a' })).toString('base64url')
  const cmd = ['setup','antigravity']
  const output = await invoke(home, cmd, [['Dán mã', code('https://api.hugorix.com/v1')], ['[y/N]', 'n']], {})
  assert.ok(!output.includes('demo-secret-key'))
  await assert.rejects(invoke(home, cmd, [['Dán mã', code('https://other.invalid/v1')]], {}), /api.hugorix.com/)
  await assert.rejects(invoke(home, ['activate','antigravity'], [], {}), /khóa API thường/)
  await assert.rejects(readFile(join(home,'hrx','antigravity','state.json')), {code:'ENOENT'})
})

test('Windows IDE setup, status, repair and restore use an isolated state', {skip:process.platform !== 'win32'}, async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-ide-cli-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const app = join(home,'Programs','Antigravity IDE','resources','app')
  const ext = join(app,'extensions','agy','vscode')
  await mkdir(ext,{recursive:true})
  await writeFile(join(app,'product.json'),JSON.stringify({nameLong:'Antigravity IDE',ideVersion:'2.6.0'}))
  await writeFile(join(ext,'extension.js'),'ANTIGRAVITY_VSCODE_HOST --hub')
  const mock = 'globalThis.fetch = async (url, options) => { if(url !== "https://api.hugorix.com/v1/models?format=efforts" || options.headers.Authorization !== "Bearer demo-secret-key") throw Error("unexpected request"); return Response.json({data:[{id:"gpt-a"},{id:"gpt-b"}]}) }'
  const env = {LOCALAPPDATA:home,USERPROFILE:home,HOME:home,NODE_OPTIONS:'--import=data:text/javascript;base64,'+Buffer.from(mock).toString('base64')}
  const path = join(home,'hrx','antigravity','state.json')
  const result = await invoke(home, ['setup','antigravity'], [['Dán mã','demo-secret-key'],['[y/N]','y']],env)
  assert.match(result,/hrx run antigravity/)
  assert.ok(!result.includes('demo-secret-key'))
  assert.equal(JSON.parse(await readFile(path,'utf8')).model,'gpt-a')
  assert.match(await invoke(home,['status','antigravity'],[],env),/2 model HRX/)
  await invoke(home,['repair','antigravity'],[],env)
  await invoke(home,['restore','antigravity'],[],env)
  await assert.rejects(readFile(path),{code:'ENOENT'})
})

test('hrx opens the client menu, uses the official gateway and cancels without writing credentials', async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-menu-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const env = { HOME: home, USERPROFILE: home, CLINE_PROVIDER_SETTINGS_PATH: join(home, 'providers.json') }
  assert.match(await invoke(home, [], [['Chọn thao tác', '0']], env), /HRX CLI/)
  const output = await invoke(home, [], [
    ['Chọn thao tác', '2'], ['Chọn số hoặc', 'cline'], ['Dán khóa API', 'sk-example'], ['[y/N]', 'n'],
  ], env)
  assert.ok(output.includes('https://api.hugorix.com/v1'))
  assert.ok(!output.includes('sk-example'))
  await assert.rejects(readFile(env.CLINE_PROVIDER_SETTINGS_PATH), { code: 'ENOENT' })
  await assert.rejects(invoke(home, [], [['Chọn thao tác', '1'], ['Chọn số hoặc', 'not-an-app']], env), /danh sách/)
  await assert.rejects(readFile(join(home, 'config.toml')), { code: 'ENOENT' })
})

test('setup commands install each client in isolation and Cursor uses the returned alias', async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-apps-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const env = {
    HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), PI_CODING_AGENT_DIR: join(home, 'omp'),
    CONTINUE_GLOBAL_DIR: join(home, '.continue'), CRUSH_GLOBAL_CONFIG: join(home, 'crush'),
    CLINE_PROVIDER_SETTINGS_PATH: join(home, 'cline', 'providers.json'), CODEWHALE_HOME: join(home, 'codewhale'),
    OPENCODE_CONFIG: join(home, 'open', 'opencode.jsonc'),
  }
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/api/v1/hrx/activate') {
      assert.equal(req.headers.authorization, 'Bearer hrxs_' + 'x'.repeat(43))
      return res.end(JSON.stringify({ code: 0, data: { state: 'active', model: 'gpt-test', credential: 'sk-local' } }))
    }
    assert.equal(req.headers.authorization, 'Bearer sk-local')
    res.end(JSON.stringify({ data: [{ id: req.url === '/tenant/cursor/v1/models' ? 'hrx/gpt-test' : 'gpt-test' }] }))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  const url = 'http://127.0.0.1:' + server.address().port + '/tenant/v1'
  const delivery = 'hrx1.' + Buffer.from(new URL(url).origin).toString('base64url') + '.hrxs_' + 'x'.repeat(43)
  for (const [client, file] of [['opencode', env.OPENCODE_CONFIG], ['omp', join(env.PI_CODING_AGENT_DIR, 'models.yml')],
    ['pi', join(env.PI_CODING_AGENT_DIR, 'models.json')], ['crush', join(env.CRUSH_GLOBAL_CONFIG, 'crush.json')],
    ['continue', join(env.CONTINUE_GLOBAL_DIR, 'config.yaml')], ['droid', join(home, '.factory', 'settings.json')],
    ['claude', join(env.CLAUDE_CONFIG_DIR, 'settings.json')], ['grok', join(home, '.grok', 'config.toml')],
    ['cline', env.CLINE_PROVIDER_SETTINGS_PATH], ['kilo', join(home, '.config', 'kilo', 'kilo.jsonc')],
    ['aider', join(home, '.aider.conf.yml')], ['qwen', join(home, '.qwen', 'settings.json')],
    ['codewhale', join(env.CODEWHALE_HOME, 'config.toml')],
    ['roo', join(home, 'hrx', 'profiles', 'roo', 'HRX.json')],
    ['jcode', join(home, 'hrx', 'profiles', 'jcode', 'config.toml')],
    ['forge', join(home, 'hrx', 'profiles', 'forge', '.forge.toml')],
    ['smelt', join(home, 'hrx', 'profiles', 'smelt', 'connection.json')],
    ['webui', join(home, 'hrx', 'profiles', 'webui', 'connection.json')],
    ['gemini', join(home, '.gemini', '.env')], ['cursor', null]]) {
    const code = 'hrxapi1.' + Buffer.from(JSON.stringify({ client, baseUrl: url, apiKey: 'sk-local', wire: 'responses' })).toString('base64url')
    const result = await invoke(home, ['setup', client], [['Dán mã', code], ['[y/N]', 'y']], env)
    if (!file) { assert.match(result, /\/tenant\/cursor\/v1[\s\S]+hrx\/gpt-test/); continue }
    assert.ok((await readFile(file, 'utf8')).includes('gpt-test'))
    assert.ok(!result.includes('sk-local'))
    await invoke(home, ['repair', client], [], env)
    await invoke(home, ['restore', client], [], env)
    await assert.rejects(readFile(file), { code: 'ENOENT' })
    if (['pi', 'crush', 'continue', 'droid', 'cline', 'kilo', 'qwen', 'aider', 'codewhale', 'roo', 'jcode', 'forge', 'smelt', 'webui'].includes(client)) {
      await invoke(home, ['activate', client], [['Dán mã', delivery], ['[y/N]', 'y']], env)
      const config = await readFile(file, 'utf8')
      assert.ok(config.includes('/api/v1/hrx/v1') && !config.includes('hrxs_'))
      assert.equal(config.includes('sk-local'), !['jcode', 'forge', 'smelt', 'webui'].includes(client))
      if (client === 'cline') await assert.rejects(invoke(home, ['model', client, 'other'], [], env), /model của đơn/)
      await invoke(home, ['restore', client], [], env)
      await assert.rejects(readFile(file), { code: 'ENOENT' })
    }
  }
  await assert.rejects(readFile(join(home, 'config.toml')), { code: 'ENOENT' })
})
test('hrx model switches only selected models without a new setup code and restores each config', async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-switch-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const env = { HOME: home, USERPROFILE: home, CLINE_PROVIDER_SETTINGS_PATH: join(home, 'providers.json'), CODEWHALE_HOME: home }
  let ids = ['first', 'second', 'third', 'gpt-image-1']
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer sk-test')
    res.end(JSON.stringify({ data: ids.map(id => ({ id })) }))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
  const profile = (client, name) => join(home, 'hrx', 'profiles', client, name)
  const setup = (client, models) => {
    const data = { client, baseUrl, apiKey: 'sk-test', model: 'first', models }
    const code = 'hrxapi1.' + Buffer.from(JSON.stringify(data)).toString('base64url')
    return invoke(home, ['setup', client], [['Dán mã', code], ['[y/N]', 'y']], env)
  }
  for (const [client, file] of [
    ['cline', env.CLINE_PROVIDER_SETTINGS_PATH], ['aider', join(home, '.aider.conf.yml')],
    ['codewhale', join(home, 'config.toml')], ['smelt', profile('smelt', 'connection.json')],
    ['forge', profile('forge', '.forge.toml')], ['webui', profile('webui', 'connection.json')],
  ]) {
    const original = client === 'cline' ? '{"version":1,"providers":{},"modes":{}}' : null
    if (original) await writeFile(file, original)
    await setup(client, ['first', 'third'])
    const before = await readFile(file, 'utf8')
    assert.match(before, /first/)
    await assert.rejects(invoke(home, ['model', client, 'second'], [], env), /không nằm trong danh sách/)
    assert.equal(await readFile(file, 'utf8'), before)
    const out = await invoke(home, ['model', client], [['Chọn số model', '2']], env)
    assert.match(out, /1\. first[\s\S]+2\. third/)
    assert.doesNotMatch(out, /second|sk-test|gpt-image/)
    assert.match(await readFile(file, 'utf8'), /third/)
    await invoke(home, ['model', client, 'first'], [], env)
    assert.match(await readFile(file, 'utf8'), /first/)
    await invoke(home, ['restore', client], [], env)
    if (original) assert.equal(await readFile(file, 'utf8'), original)
    else await assert.rejects(readFile(file), { code: 'ENOENT' })
  }
  await setup('cline', undefined)
  ids = ['third', 'new', 'gpt-image-1']
  await invoke(home, ['model', 'cline', 'new'], [], env)
  const saved = await readFile(env.CLINE_PROVIDER_SETTINGS_PATH, 'utf8')
  assert.equal(JSON.parse(saved).providers['openai-compatible'].settings.model, 'new')
  await assert.rejects(invoke(home, ['model', 'cline', 'gpt-image-1'], [], env), /không nằm trong danh sách/)
  await assert.rejects(invoke(home, ['model', 'cline'], [['Chọn số model', '9']], env), /Số model/)
  assert.equal(await readFile(env.CLINE_PROVIDER_SETTINGS_PATH, 'utf8'), saved)
  await invoke(home, ['restore', 'cline'], [], env)
})
test('effort switches a saved client without repasting a key, validates levels and restores auto', async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-effort-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const file = join(home, 'providers.json')
  const env = { HOME: home, USERPROFILE: home, CLINE_PROVIDER_SETTINGS_PATH: file }
  const server = http.createServer((req,res) => {
    assert.equal(req.headers.authorization, 'Bearer sk-test')
    res.end(JSON.stringify({data:[{id:'gpt-6.3-astra',hrx_efforts:['low','high']}]}))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/tenant/v1'
  const code = 'hrxapi1.' + Buffer.from(JSON.stringify({client:'cline',baseUrl,apiKey:'sk-test',model:'gpt-6.3-astra'})).toString('base64url')
  await invoke(home,['setup','cline'],[['Dán mã',code],['[y/N]','y']],env)
  const url = async () => JSON.parse(await readFile(file,'utf8')).providers['openai-compatible'].settings.baseUrl
  const change = level => invoke(home,['effort','cline',level],[],env)
  const choices = await invoke(home,['effort','cline'],[['Chọn mức','2']],env)
  assert.match(choices,/gpt-6\.3-astra · Thinking effort/)
  assert.match(choices,/1\. Low[\s\S]*2\. High/)
  assert.doesNotMatch(choices,/Extra High|Max|sk-test/)
  assert.equal(await url(),baseUrl.replace('/v1','/effort/high/v1'))
  await invoke(home,[],[['Chọn thao tác','9'],['Chọn số hoặc','cline'],['Chọn mức','0']],env)
  assert.equal(await url(),baseUrl)
  await change('high')
  assert.equal(await url(),baseUrl.replace('/v1','/effort/high/v1'))
  await assert.rejects(change('max'),/không được hỗ trợ/)
  assert.equal(await url(),baseUrl.replace('/v1','/effort/high/v1'))
  await change('low')
  assert.equal(await url(),baseUrl.replace('/v1','/effort/low/v1'))
  await change('auto')
  assert.equal(await url(),baseUrl)
  await invoke(home,['restore','cline'],[],env)
  await assert.rejects(readFile(file),{code:'ENOENT'})
})

test('Pi refreshes all or selected models on repair, reconfigures once and restores the original file', async t => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-many-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const env = { PI_CODING_AGENT_DIR: home, CLAUDE_CONFIG_DIR: home }
  let ids = ['first', 'second', 'third', 'gpt-image-2', 'text-embedding-3-small']
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer sk-demo')
    res.end(JSON.stringify({ data: [...ids.map(id => ({ id })), { id: 'video', supported_endpoints: ['/v1/videos'] }] }))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
  const file = join(home, 'models.json')
  const original = '{"providers":{"user":{"models":[]}}}'
  await writeFile(file, original)
  const run = cmd => invoke(home, [cmd, 'pi'], [], env)
  const setup = (options, client = 'pi') => {
    const code = 'hrxapi1.' + Buffer.from(JSON.stringify({ client, baseUrl, apiKey: 'sk-demo', model: 'second', ...options })).toString('base64url')
    return invoke(home, ['setup', client], [['Dán mã', code], ['[y/N]', 'y']], env)
  }
  const saved = async () => JSON.parse(await readFile(file, 'utf8')).providers.hrx.models.map(entry => entry.id)
  await setup({})
  assert.deepEqual(await saved(), ['second'])
  await setup({ models: 'all' })
  assert.deepEqual(await saved(), ['second', 'first', 'third'])
  ids = ['first', 'second', 'fourth']
  await run('repair')
  assert.deepEqual(await saved(), ['second', 'first', 'fourth'])
  await setup({ models: ['first', 'second'] })
  await run('repair')
  assert.deepEqual(await saved(), ['second', 'first'])
  ids = ['second', 'fourth']
  await assert.rejects(run('repair'), /Danh sách model/)
  assert.deepEqual(await saved(), ['second', 'first'])
  await run('restore')
  assert.equal(await readFile(file, 'utf8'), original)
  await setup({ claudeModels: { opus: 'fourth', sonnet: 'second', haiku: 'fourth' } }, 'claude')
  const claude = JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'))
  assert.equal(claude.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'fourth')
  await invoke(home, ['restore', 'claude'], [], env)
})

function invoke(home, args, answers = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, CODEX_HOME: home, ...env },
      windowsHide: true,
    })
    let out = '',
      err = '',
      index = 0
    const timeout = setTimeout(() => {
      child.kill()
      reject(Error('CLI prompt timed out: ' + out))
    }, 10000)
    child.stdout.on('data', (chunk) => {
      out += chunk
      while (index < answers.length && out.includes(answers[index][0]))
        child.stdin.write(answers[index++][1] + '\n')
    })
    child.stderr.on('data', (chunk) => {
      err += chunk
    })
    child.on('error', reject)
    child.on('close', (status) => {
      clearTimeout(timeout)
      if (status === 0) resolve(out)
      else reject(Error(err))
    })
  })
}
test('sale code activates, status reads the runtime key, and restore preserves subsequent edits', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'hrx-cli-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const file = join(home, 'config.toml'),
    original = 'model = "old"\nmodel_catalog_json = "previous.json"\n[projects.demo]\ntrust_level = "trusted"\n'
  await writeFile(file, original)
  const code = 'hrxs_' + 'x'.repeat(43),
    key = 'hrxk_' + 'y'.repeat(43)
  const calls = []
  const model = 'gpt-6.2-astra'
  const descriptor = { slug: model, display_name: 'GPT-6.2-Astra', supported_reasoning_levels: [{ effort: 'xhigh' }] }
  const second = { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol' }
  const server = http.createServer((req, res) => {
    calls.push([req.url, req.headers.authorization])
    res.setHeader('Content-Type', 'application/json')
    if (req.url.startsWith('/api/v1/hrx/v1/models?'))
      return res.end(JSON.stringify({ models: [{ slug: 'other' }, second, descriptor] }))
    res.end(
      JSON.stringify({
        code: 0,
        data: {
          state: 'active',
          name: '100M',
          model,
          models: [model, second.slug],
          credential: key,
          token_limit: 100000000,
          tokens_available: 99990000,
        },
      }),
    )
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise((r) => server.close(r)))
  const origin = 'http://127.0.0.1:' + server.address().port
  const delivery = 'hrx1.' + Buffer.from(origin).toString('base64url') + '.' + code
  await invoke(
    home,
    ['activate'],
    [
      ['Dán mã', delivery],
      ['[y/N]', 'y'],
    ],
  )
  const config = await readFile(file, 'utf8')
  assert.ok(config.includes(origin))
  assert.ok(config.includes(key))
  assert.ok(!config.includes(code))
  const doc = parse(config)
  assert.equal(doc.model, model)
  assert.equal(doc.model_providers.hrx.base_url, origin + '/api/v1/hrx/v1')
  const catalog = JSON.parse(await readFile(doc.model_catalog_json, 'utf8'))
  assert.deepEqual(catalog.models.map(m => [m.slug, m.display_name]), [
    [model, 'HRX API GPT-6.2 Astra'],
    [second.slug, 'HRX API GPT-6.2 Sol'],
  ])
  assert.deepEqual(catalog.models[0].supported_reasoning_levels, descriptor.supported_reasoning_levels)
  assert.match(await invoke(home, ['status']), /99.990.000/)
  await writeFile(file, config + '\n[features]\ntest = true\n')
  await writeFile(join(home, 'models_cache.json'), JSON.stringify({ models: [descriptor, second, { slug: 'other' }] }))
  await invoke(home, ['repair'])
  assert.equal(parse(await readFile(file, 'utf8')).model_catalog_json, doc.model_catalog_json)
  await invoke(home, ['restore'])
  assert.equal(await readFile(file, 'utf8'), original + '\n[features]\ntest = true\n')
  assert.deepEqual(calls, [
    ['/api/v1/hrx/activate', 'Bearer ' + code],
    ['/api/v1/hrx/v1/models?client_version=0.158.0', 'Bearer ' + key],
    ['/api/v1/hrx/status', 'Bearer ' + key],
    ['/api/v1/hrx/status', 'Bearer ' + key],
  ])
})

test('regular keys use Codex discovery for setup, status and repair, and restore existing settings', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'regular-key-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const file = join(home, 'config.toml')
  const original = 'review_model = "old"\n[features]\ncustom = true\nimage_generation = false\n'
  await writeFile(file, original)
  const key = 'sk-test-only'
  const requests = []
  const server = http.createServer((req, res) => {
    requests.push([req.method, req.url, req.headers.authorization])
    res.setHeader('Content-Type', 'application/json')
    if (req.headers.authorization !== 'Bearer ' + key) {
      res.writeHead(401)
      return res.end(JSON.stringify({ message: 'test' }))
    }
    res.end(JSON.stringify({ models: [{ slug: 'hidden', visibility: 'hide' }, { slug: 'available', visibility: 'list' }] }))
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/tenant/v1'
  const code = 'hrxapi1.' + Buffer.from(JSON.stringify({
    baseUrl, apiKey: key, model: 'missing', openai: true, websocket: true, localCatalog: true,
  })).toString('base64url')
  await invoke(home, ['setup'], [['Dán mã', code], ['[y/N]', 'n']])
  assert.equal(requests.length, 0)
  assert.equal(await readFile(file, 'utf8'), original)
  const out = await invoke(home, ['setup'], [['Dán mã', code], ['[y/N]', 'y']])
  assert.ok(!out.includes(key) && !out.includes(code))
  let doc = parse(await readFile(file, 'utf8'))
  assert.equal(doc.model, 'available')
  assert.equal(doc.review_model, 'available')
  assert.equal(doc.model_providers.hrx.base_url, baseUrl)
  assert.equal(doc.model_providers.hrx.supports_websockets, true)
  assert.equal(doc.model_providers.hrx.experimental_bearer_token, key)
  assert.equal(doc.features.image_generation, true)
  assert.equal(doc.features.responses_websockets_v2, true)
  assert.equal(doc.features.custom, true)
  assert.equal(JSON.parse(await readFile(doc.model_catalog_json, 'utf8')).models[1].slug, 'available')
  assert.match(await invoke(home, ['status']), /1 model/)
  await invoke(home, ['repair'])
  const beforeFailure = await readFile(file, 'utf8')
  await assert.rejects(invoke(home, ['setup', baseUrl], [['Dán khóa', 'invalid'], ['[y/N]', 'y']]), /401/)
  assert.equal(await readFile(file, 'utf8'), beforeFailure)
  await invoke(home, ['setup', baseUrl], [['Dán khóa', key], ['[y/N]', 'y']])
  doc = parse(await readFile(file, 'utf8'))
  assert.equal(doc.model_providers.hrx.model_catalog_url, baseUrl + '/models')
  assert.equal(doc.features.api_key_model_discovery, true)
  assert.equal(doc.features.image_generation, false)
  await invoke(home, ['restore'])
  assert.equal(await readFile(file, 'utf8'), original)
  assert.ok(requests.every(([method, url]) => method === 'GET' && url === '/tenant/v1/models?client_version=0.158.0'))
})
