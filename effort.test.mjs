import test from 'node:test'
import assert from 'node:assert/strict'
import { clientConfig, restoreClientConfig } from './clients.mjs'
import { effortCatalog, mergeCatalog } from './antigravity.mjs'
import { toChat } from './antigravity-chat.mjs'
import { readEfforts, effortLevels } from './effort.mjs'
import { apiKeySetup, apiKeyCatalog, codexLocalCatalog } from './api-key.mjs'

const model = 'gpt-6.3-astra'
const settings = { origin: 'https://example.test/v1', model, key: 'sk-test', preferredEffort: 'high', wire: 'responses' }
const ids = [model, 'other']
const efforts = new Map([[model, effortLevels]])

test('IDE groups variants by label, sends the real model, and keeps the original model slots', () => {
  const list = Array.from({length:9},(_,i) => 'm'+i)
  const caps = new Map(list.map(id => [id, effortLevels]))
  const {slots, rows} = effortCatalog(list,caps,{m0:1606})
  assert.equal(rows.length,45)
  assert.equal(slots.m0,1606)
  assert.deepEqual(effortCatalog([...list].reverse(),caps,slots).slots,slots)
  const {catalog} = mergeCatalog({models:{google:{}},groupedModels:{}}, rows)
  const high = rows.find(row => row.model === 'm1' && row.effort === 'xhigh')
  assert.equal(catalog.models[high.slug].displayName, 'HRX · m1 (Extra High)')
  assert.deepEqual(toChat(high.model,{},high.effort), {model:'m1',messages:[],reasoning_effort:'xhigh'})
  const larger = Array.from({length:18},(_,i)=>'m'+i)
  const next = effortCatalog(larger,new Map(larger.map(id=>[id,effortLevels])),slots)
  assert.equal(next.rows.length,49)
  assert.equal(new Set(next.rows.map(r=>r.slot)).size,49)
  assert.ok(larger.every(id => next.rows.filter(row=>row.model===id).length>=2))
})

test('Antigravity native picker has one group per model, even when upgrading an eight-model profile', () => {
  const models = ['gpt-6.3-astra','gpt-6.2-sol','gpt-6.2-astra','gpt-6.1-sol','gpt-6.1-terra','gpt-6','gpt-6-sol','gpt-6-luna','gpt-6-astra']
  const caps = new Map(models.map(id => [id, effortLevels]))
  const previous = effortCatalog(models.slice(1), caps)
  const {rows} = effortCatalog(models, caps, previous.slots)
  const original = {models:{google:{}},groupedModels:{gemini:{displayName:'Gemini'}},agentModelSorts:[{groups:[{modelIds:['google']}]}]}
  const {catalog,active} = mergeCatalog(original, rows)
  assert.equal(active.length,45)
  assert.equal(new Set(active.map(row=>row.slot)).size,45)
  assert.equal(Object.keys(catalog.groupedModels).length,10)
  assert.equal(Object.keys(original.groupedModels).length,1)
  const sorted = catalog.agentModelSorts[0].groups[0].modelIds
  for (const model of models) {
    const row = active.find(row => row.model === model)
    const group = catalog.groupedModels[row.group]
    assert.equal(group.displayName, 'HRX · '+model)
    assert.deepEqual(group.supportedThinkingLevels.map(v=>v.thinkingSuffix),effortLevels)
    for (const level of effortLevels) {
      const slug = row.group+'-'+level
      assert.ok(sorted.includes(slug))
      const variant = rows.find(item=>item.slug===slug)
      assert.equal(catalog.models[slug].model,variant.symbol)
      assert.deepEqual([variant.model,variant.effort],[model,level])
    }
  }
  const legacy = mergeCatalog({models:{google:{}}}, rows)
  assert.deepEqual(legacy.active.map(row=>row.model),models)
  assert.equal(legacy.catalog.groupedModels,undefined)
  const collision = mergeCatalog({...original,models:{google:{model:rows[0].symbol}}},rows)
  assert.equal(collision.active.length,44)
  assert.ok(!collision.catalog.groupedModels[rows[0].group].supportedThinkingLevels.some(l=>l.thinkingSuffix==='medium'))
})

test('use only advertised effort levels and retain one entry for other models', () => {
  const map = new Map()
  readEfforts([{id:model,hrx_efforts:['low','high','extra']},{id:'hidden',hrx_efforts:effortLevels},{id:'other'}],ids,map)
  assert.deepEqual([...map],[[model,['low','high']]])
  const rows = effortCatalog(ids,map).rows
  assert.equal(rows.length,3)
  assert.equal(rows.at(-1).effort,undefined)
})

test('native model controls and Claude restore', () => {
  const source = '{"model":"old","effortLevel":"low","env":{"KEEP":"yes"}}'
  const written = clientConfig('claude','',source,{...settings,claudeModels:{haiku:model}},ids,efforts)
  const doc = JSON.parse(written)
  assert.equal(doc.model,model)
  assert.equal(doc.env.ANTHROPIC_SMALL_FAST_MODEL,model)
  assert.equal(doc.env.ANTHROPIC_DEFAULT_SONNET_MODEL_SUPPORTED_CAPABILITIES,'effort,xhigh_effort,max_effort')
  assert.equal(doc.effortLevel,'high')
  assert.equal(doc.env.CLAUDE_CODE_EFFORT_LEVEL,undefined)
  const max = clientConfig('claude','',source,{...settings,preferredEffort:'max'},ids,efforts)
  const current = JSON.parse(max)
  assert.equal(current.env.CLAUDE_CODE_EFFORT_LEVEL,'max')
  current.env.LATER = 'ok'
  const clean = restoreClientConfig('claude',{original:source,written:max},JSON.stringify(current))
  assert.deepEqual(JSON.parse(clean).env,{KEEP:'yes',LATER:'ok'})
  doc.env.LATER = 'ok'
  const restored = JSON.parse(restoreClientConfig('claude',{original:source,written},JSON.stringify(doc)))
  assert.equal(restored.effortLevel,'low')
  assert.equal(restored.model,'old')
  assert.deepEqual(restored.env,{KEEP:'yes',LATER:'ok'})
  const config = id => JSON.parse(clientConfig(id,'','',settings,ids,efforts))
  assert.equal(config('pi').providers.hrx.models[0].thinkingLevelMap.max,'max')
  assert.equal(config('kilo').provider.hrx.models[model].variants.high.reasoningEffort,'high')
  const models = config('opencode').provider.hrx.models
  assert.deepEqual(models[model].options,{store:false,reasoningEffort:'high'})
  assert.equal(models[model].variants.xhigh.reasoningEffort,'xhigh')
  assert.equal(models.other.variants,undefined)
})

test('Codex 0.142.5 loads a local catalog without dropping effort settings', () => {
  const source = {slug:model,input_modalities:['text','image','audio'],model_messages:{instructions_template:'use tools'},supported_reasoning_levels:[{effort:'max'}]}
  const input = JSON.stringify({models:[source]})
  assert.equal(codexLocalCatalog(input,'0.179.0'),undefined)
  const result = JSON.parse(codexLocalCatalog(input,'0.142.5')).models[0]
  assert.deepEqual(result,{...source,input_modalities:['text','image'],base_instructions:'use tools'})
})

test('Codex validates the requested setting against the actual model manifest', async t => {
  const code = effort=>'hrxapi1.'+Buffer.from(JSON.stringify({baseUrl:settings.origin,apiKey:settings.key,model,effort})).toString('base64url')
  t.mock.method(globalThis,'fetch',async()=>Response.json({models:[{slug:model,supported_reasoning_levels:[{effort:'high'}]}]}))
  assert.equal((await apiKeyCatalog(apiKeySetup(code('high')))).effort,'high')
  await assert.rejects(apiKeyCatalog(apiKeySetup(code('max'))))
  assert.throws(()=>apiKeySetup(code('unknown')))
})
