import test from 'node:test'
import assert from 'node:assert/strict'
import { parse as jsonc } from 'jsonc-parser'
import { parse as yaml } from 'yaml'
import { parse as toml } from 'smol-toml'
import { clientConfig, clientModels, clientLaunch, launcherClients, restoreClientConfig } from './clients.mjs'

const settings = { origin: 'https://example.test/tenant/v1', key: 'sk-local', model: 'gpt-test', wire: 'responses' }
const models = ['gpt-test', 'second']

for (const [client, readIDs] of [
  ['pi', text => JSON.parse(text).providers.hrx.models.map(m => m.id)],
  ['crush', text => JSON.parse(text).providers.hrx.models.map(m => m.id)],
  ['kilo', text => Object.keys(jsonc(text).provider.hrx.models)],
  ['droid', text => JSON.parse(text).customModels.map(m => m.model)],
  ['continue', text => yaml(text).models.map(m => m.model)],
  ['qwen', text => JSON.parse(text).modelProviders.openai.map(m => m.id)],
  ['roo', text => Object.values(JSON.parse(text).providerProfiles.apiConfigs).map(m => m.openAiModelId)],
  ['jcode', text => toml(text).providers.hrx.models.map(m => m.id)],
]) test(client + ' supports all, subset, single and scoped passes', () => {
  const ids = [...models, 'third']
  const write = (models, extra = {}) => clientConfig(client, '', '', { ...settings, model: 'second', models, ...extra }, ids)
  const all = write('all')
  assert.deepEqual(readIDs(all), ['second', 'gpt-test', 'third'])
  assert.deepEqual(readIDs(write(['third', 'second', 'third'])), ['second', 'third'])
  assert.deepEqual(readIDs(write(undefined)), ['second'])
  assert.deepEqual(readIDs(write('all', { kind: 'pass' })), ['second'])
  for (const bad of [[], ['third'], ['second', 'unknown'], ['second', 1], 'second', null])
    assert.throws(() => write(bad))
  assert.equal(restoreClientConfig(client, { original: null, written: all }, all), null)
  if (client === 'qwen') assert.equal(JSON.parse(all).model.name, 'second')
  if (client === 'jcode') assert.equal(toml(all).providers.hrx.default_model, 'second')
  if (client === 'roo') assert.equal(JSON.parse(all).providerProfiles.currentApiConfigName, 'HRX · second')
})

for (const [client, original, key] of [
  ['continue', { models: [{ name: 'Personal' }] }, 'models'],
  ['droid', { customModels: [{ displayName: 'Personal' }] }, 'customModels'],
]) test(client + ' restores all inserted rows while preserving later user edits', () => {
  const source = JSON.stringify(original)
  const written = clientConfig(client, '', source, { ...settings, models: 'all' }, models)
  const edited = yaml(written)
  edited[key].push({ name: 'later' })
  const restore = () => yaml(restoreClientConfig(client, { original: source, written }, JSON.stringify(edited)))
  assert.deepEqual(restore()[key], [...original[key], { name: 'later' }])
  edited[key][1].model = 'changed'
  assert.throws(restore)
})

test('Claude family overrides use only authorized models', () => {
  const write = claudeModels => JSON.parse(clientConfig('claude', '', '', { ...settings, claudeModels }, models)).env
  const env = write({ opus: 'second', sonnet: 'gpt-test', haiku: 'second' })
  assert.equal(env.ANTHROPIC_MODEL, 'gpt-test')
  assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'second')
  assert.equal(env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'gpt-test')
  assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'second')
  assert.throws(() => write({ opus: 'gone' }))
  assert.throws(() => write({ other: 'second' }))
})

test('Cline CLI 3 uses the compatible provider and preserves other credentials and modes', () => {
  const original = JSON.stringify({ version: 1, modes: {}, lastUsedProvider: 'other', providers: { other: { settings: { model: 'old' } } } })
  const written = clientConfig('cline', '', original, settings, models)
  const doc = JSON.parse(written)
  assert.equal(doc.lastUsedProvider, 'openai-compatible')
  assert.equal(doc.providers.other.settings.model, 'old')
  assert.deepEqual(doc.providers['openai-compatible'].settings, {
    provider: 'openai-compatible', model: settings.model, baseUrl: settings.origin, apiKey: settings.key,
  })
  doc.modes = { keep: true }
  const restored = JSON.parse(restoreClientConfig('cline', { original, written }, JSON.stringify(doc)))
  assert.deepEqual(restored, { ...JSON.parse(original), modes: doc.modes })
})

test('Qwen selects the new model and binds envKey without losing another provider', () => {
  const original = '{"security":{"auth":{"selectedType":"gemini"}},"modelProviders":{"openai":[{"id":"other"}]}}'
  const written = clientConfig('qwen', '', original, settings, models)
  const doc = JSON.parse(written)
  assert.equal(doc.model.name, settings.model)
  assert.equal(doc.security.auth.selectedType, 'openai')
  const [other, added] = doc.modelProviders.openai
  assert.equal(other.id, 'other')
  assert.equal(added.baseUrl, settings.origin)
  assert.equal(doc.env[added.envKey], settings.key)
  assert.throws(() => clientConfig('qwen', '', written, settings, models))
  assert.equal(restoreClientConfig('qwen', { original, written }, written), original)
})

test('Aider, CodeWhale and Roo use native YAML, TOML and importable JSON respectively', () => {
  const aider = yaml(clientConfig('aider', '', 'dark-mode: true\n', settings, models))
  assert.deepEqual(aider, { 'dark-mode': true, 'openai-api-key': settings.key, 'openai-api-base': settings.origin, model: 'openai/gpt-test' })
  const whale = toml(clientConfig('codewhale', '', 'theme = "custom"', settings, models))
  assert.equal(whale.theme, 'custom')
  assert.equal(whale.providers.hrx.api_key, settings.key)
  assert.equal(whale.providers.hrx.base_url, settings.origin)
  const roo = JSON.parse(clientConfig('roo', '', '', settings, models)).providerProfiles
  assert.equal(roo.apiConfigs[roo.currentApiConfigName].openAiModelId, settings.model)
  assert.equal(roo.apiConfigs[roo.currentApiConfigName].openAiApiKey, settings.key)
})

for (const client of launcherClients) test(client + ' uses the key only in the launched app environment', () => {
  const file = clientConfig(client, '', '', settings, models)
  const { command, args, env } = clientLaunch(client, 'profiles/config', settings)
  assert.ok(!file.includes(settings.key))
  assert.ok(!JSON.stringify(args).includes(settings.key))
  assert.ok(Object.values(env).includes(settings.key))
  if (client === 'forge') assert.equal(toml(file).session.provider_id, 'hrx')
  if (client === 'jcode') assert.equal(toml(file).providers.hrx.default_model, settings.model)
  if (client === 'smelt') assert.equal(args[args.indexOf('--api-base') + 1], settings.origin)
  if (client === 'webui') {
    assert.equal(command, 'open-webui')
    assert.equal(env.OPENAI_API_BASE_URLS, settings.origin)
    assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1')
  }
})

for (const [client, source, parse] of [
  ['kilo', '{"provider":{"other":{}}}', jsonc],
  ['pi', '{"providers":{"local":{"models":[]}}}', JSON.parse],
  ['crush', '{"providers":{"local":{"models":[]}}}', JSON.parse],
  ['droid', '{"customModels":[{"model":"user-model"}]}', JSON.parse],
  ['continue', 'name: Local\nversion: 1.0.0\nschema: v1\nmodels:\n  - name: Personal\n', yaml],
]) test(client + ' adds one Chat Completions model and restores only its own changes', () => {
  const written = clientConfig(client, '', source, settings, models)
  const doc = parse(written)
  const state = { written, original: source }
  if (client === 'pi') assert.equal(doc.providers.hrx.api, 'openai-completions')
  if (client === 'crush') assert.equal(doc.providers.hrx.type, 'completions')
  if (client === 'droid') assert.equal(doc.customModels[1].provider, 'generic-chat-completion-api')
  if (client === 'continue') assert.equal(doc.models[1].provider, 'openai')
  assert.ok(written.includes(settings.origin) && written.includes(settings.model) && !written.includes('second'))
  assert.equal(restoreClientConfig(client, state, written), source)
  const edited = JSON.stringify({ ...doc, theme: 'dark' })
  assert.deepEqual(parse(restoreClientConfig(client, state, edited)), { ...parse(source), theme: 'dark' })
  assert.throws(() => restoreClientConfig(client, state, edited.replace('sk-local', 'new-secret')))
  assert.throws(() => clientConfig(client, '', written, settings, models))
  assert.throws(() => clientConfig(client, '', source, { ...settings, model: 'removed' }, models))
  assert.throws(() => clientConfig(client, '', source, { ...settings, origin: 'https://host.test/$(bad)' }, models))
})

test('incorrect client configuration shapes fail before writing', () => {
  for (const [client, source] of [['droid', '{"customModels":{}}'], ['pi', '{"providers":[]}'],
    ['crush', '{bad'], ['continue', 'models: broken']]) {
    assert.throws(() => clientConfig(client, '', source, settings, models))
  }
})

for (const [app, original, parse] of [
  ['opencode', '{// personal config\n"provider":{"other":{"name":"Other"}},}', jsonc],
  ['omp', '# personal config\nproviders:\n  other: { name: Other }\n', yaml],
  ['claude', '{"env":{"KEEP":"1","ANTHROPIC_MODEL":"personal"}}', JSON.parse],
  ['antigravity-app', '{"gateway":{"enabled":false,"customHeaders":{"X-Workspace":"old"}},"models":{"personal":true,"defaultModelId":"old"}}', JSON.parse],
]) test(app + ' native config coexists with other settings and restores edits', () => {
  const written = clientConfig(app, 'config', original, settings, models)
  const doc = parse(written)
  if (app === 'omp') assert.equal(doc.providers.hrx.api, 'openai-responses')
  if (app === 'opencode') assert.deepEqual(Object.keys(doc.provider.hrx.models), models)
  if (app === 'claude') assert.equal(doc.env.ANTHROPIC_BASE_URL, 'https://example.test/tenant')
  if (app === 'antigravity-app') {
    assert.deepEqual(doc.gateway, { enabled: true, url: 'https://example.test/tenant', apiKey: 'sk-local', wireProtocol: 'openai' })
    assert.deepEqual(doc.models, { personal: true, defaultModelId: settings.model, list: models.map(modelId => ({ modelId })) })
  }
  const state = { written, original }
  assert.equal(restoreClientConfig(app, state, written), original)
  const edited = JSON.stringify({ ...doc, custom: 123 })
  const restored = parse(restoreClientConfig(app, state, edited))
  assert.deepEqual(restored, { ...parse(original), custom: 123 })
  assert.throws(() => restoreClientConfig(app, state, edited.replace('sk-local', 'modified')))
})

test('Antigravity requires HTTPS before model discovery and restores newly created settings', async () => {
  await assert.rejects(clientModels({ ...settings, origin: 'http://127.0.0.1/v1' }, 'antigravity-app'), /HTTPS/)
  const written = clientConfig('antigravity-app', '', '', settings, models)
  const state = { original: null, written }
  assert.equal(restoreClientConfig('antigravity-app', state, written), null)
  const current = { ...JSON.parse(written), theme: 'light' }
  assert.deepEqual(JSON.parse(restoreClientConfig('antigravity-app', state, JSON.stringify(current))), { theme: 'light' })
  current.models.newSetting = 1
  assert.deepEqual(JSON.parse(restoreClientConfig('antigravity-app', state, JSON.stringify(current))), { theme: 'light', models: { newSetting: 1 } })
})

test('Grok uses a model-specific endpoint and Gemini uses its native URL', () => {
  const doc = toml(clientConfig('grok', '', '', settings, models))
  assert.equal(doc.model['hrx/second'].model, 'second')
  assert.equal(doc.model['hrx/second'].api_backend, 'responses')
  const env = clientConfig('gemini', '', 'OTHER=yes\nGEMINI_MODEL="old"\n', settings, models)
  assert.match(env, /GOOGLE_GEMINI_BASE_URL="https:\/\/example.test\/tenant"/)
  assert.match(env, /OTHER=yes/)
  assert.doesNotMatch(env, /"old"/)
})
