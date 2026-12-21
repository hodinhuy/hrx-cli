import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from 'smol-toml'
import { delivery, configure, restore } from './config.mjs'

for (const file of [
  '',
  'model = "original" # note\nmodel_provider = "custom"\n\n[projects."example"]\ntrust_level = "trusted"\n',
  'model = "existing"\nweb_search = "live"',
  '# hello\r\n[features]\r\nx = true\r\n',
]) {
  test('config round-trip ' + file.length, () => {
    const merged = configure(file, 'https://hrx.example', 'test-model', 'private-test-key')
    assert.equal(parse(merged.text).model_providers.hrx.base_url, 'https://hrx.example/api/v1/hrx/v1')
    assert.equal(restore(merged.text, merged.patch), file)
    const custom = '[custom]\nuser_edit = true\n'
    assert.equal(parse(restore(merged.text + custom, merged.patch)).custom.user_edit, true)
  })
}
test('delivery restricts sale codes to a verified HTTPS origin or local testing', () => {
  const code = 'hrxs_' + 'x'.repeat(43)
  const encode = (v) => 'hrx1.' + Buffer.from(v).toString('base64url') + '.' + code
  assert.deepEqual(delivery(encode('https://hrx.example')), { origin: 'https://hrx.example', code })
  for (const url of [
    'http://example.org',
    'https://user:pass@example.org',
    'https://example.org/upload',
    'file:///tmp/test',
  ])
    assert.throws(() => delivery(encode(url)))
})
test('preserves a manually selected model and refuses to overwrite an existing provider', () => {
  const a = configure('model = "old"\n', 'https://hrx.example', 'new', 'secret')
  assert.equal(parse(restore(a.text.replace('model = "new"', 'model = "edited"'), a.patch)).model, 'edited')
  assert.throws(() => configure(a.text, 'https://hrx.example', 'new', 'secret'))
})

for (const file of ['', 'features = { custom = true, image_generation = false }\n', 'features.image_generation = false\n', '[features]\ncustom = true\n']) {
  test('regular API key feature settings round-trip ' + JSON.stringify(file), () => {
    const result = configure(file, 'https://gateway.example/v1', 'gpt-test', 'sk-local', { openai: true })
    const doc = parse(result.text)
    assert.equal(doc.model_providers.hrx.model_catalog_url, 'https://gateway.example/v1/models')
    assert.equal(doc.features.api_key_model_discovery, true)
    assert.equal(doc.features.image_generation, true)
    assert.equal(restore(result.text, result.patch), file)
  })
}
