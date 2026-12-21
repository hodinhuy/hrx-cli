import assert from 'node:assert/strict'
import test from 'node:test'
import { getUpdateNotice } from './update.mjs'

test('reports the installed and newer npm versions with the update command', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://registry.npmjs.org/hrx-cli/latest')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json({ version: '0.10.0' })
  })
  const notice = await getUpdateNotice('0.9.9')
  assert.match(notice, /0\.10\.0.*0\.9\.9/)
  assert.match(notice, /npm install -g hrx-cli@latest/)
})

test('stays quiet for current or newer installs and unavailable registry data', async t => {
  const fetchLatest = t.mock.method(globalThis, 'fetch', async () => Response.json({ version: '1.0.0' }))
  assert.equal(await getUpdateNotice('1.0.0'), undefined)
  assert.equal(await getUpdateNotice('1.0.1-beta.1'), undefined)
  fetchLatest.mock.mockImplementation(async () => Response.json({ version: 'invalid' }))
  assert.equal(await getUpdateNotice('1.0.0'), undefined)
  fetchLatest.mock.mockImplementation(async () => new Response(null, { status: 404 }))
  assert.equal(await getUpdateNotice('1.0.0'), undefined)
  fetchLatest.mock.mockImplementation(async () => { throw new Error('offline') })
  assert.equal(await getUpdateNotice('1.0.0'), undefined)
})
