import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { once } from 'node:events'
import { assignments, catalogRows, mergeCatalog, createRelay, validateOrigin } from './antigravity.mjs'
import { toChat, toAntigravity } from './antigravity-chat.mjs'

const settings = { origin: 'https://api.hugorix.com/v1', key: 'hrx-test-only' }
const ids = ['gpt-a', 'gpt-b']
const slots = assignments(ids)
const rows = catalogRows(ids, slots)
const original = { models: { a: { model: 'MODEL_PLACEHOLDER_M20' }, b: { model: 'MODEL_PLACEHOLDER_M5' } },
  agentModelSorts: [{ groups: [{ modelIds: ['a'] }, { modelIds: ['b'] }] }] }

test('catalog preserves order, reserved IDs and native slot ownership', () => {
  const { catalog } = mergeCatalog(original, rows)
  assert.deepEqual(catalog.agentModelSorts[0].groups, [{ modelIds: ['a'] }, { modelIds: ['b', ...rows.map(r => r.slug)] }])
  assert.deepEqual(Object.keys(original.models), ['a','b'])
  assert.deepEqual(assignments([...ids].reverse(), slots), slots)
  assert.notEqual(assignments(['next'], slots).next, slots['gpt-a'])
  assert.throws(() => assignments(Array.from({length:50}, (_,i) => 'm'+i)))
  const collision = { models: { native: { model: rows[0].symbol } } }
  assert.deepEqual(mergeCatalog(collision, rows).active, [rows[1]])
  assert.throws(() => validateOrigin('http://api.hugorix.com/v1'))
  assert.throws(() => validateOrigin('https://api.hugorix.com.other.example/v1'))
})

test('convert Gemini size constraints and empty objects, preserve names and pair calls', () => {
  const body = toChat('gpt-a', { request: {
    systemInstruction: { parts: [{ text: 'system' }] },
    tools: [{ functionDeclarations: [{ name:'run_workflow', parameters: { type:'OBJECT', properties:{
      Args:{ type:'OBJECT' }, count:{ type:'ARRAY', maxItems:'8', items:{ type:'STRING', minLength:'2' } },
    } } }] }],
    contents: [
      { role: 'user', parts: [{ text: 'hello' }] },
      { role: 'model', parts: [{ text: 'private', thought: true }, { functionCall:{ name:'run_workflow', args:{x:1} } }] },
      { role: 'user', parts: [{ functionResponse:{ name:'run_workflow', response:{ label: 'hello' } } }] },
    ],
  } })
  const properties = body.tools[0].function.parameters.properties
  assert.deepEqual(properties.Args, { type:'object', properties:{} })
  assert.equal(properties.count.maxItems, 8)
  assert.equal(properties.count.items.minLength, 2)
  assert.equal(body.messages[2].tool_calls[0].id,body.messages[3].tool_call_id)
  assert.ok(!JSON.stringify(body).includes('private'))
})

test('stream fragmented unicode and tool arguments, never execute an unknown or partial call', async () => {
  const event = (delta, finish_reason) => 'data: ' + JSON.stringify({choices:[{delta, finish_reason}]}) + '\r\n\r\n'
  const data = event({content:'Xin chào'}) + event({tool_calls:[{index:0,function:{name:'read_file',arguments:'{"n":'}}]})
    + event({tool_calls:[{index:0,function:{arguments:'1}'}}]},'tool_calls') + 'data: [DONE]\r\n\r\n'
  async function decode(input, allowed) {
    const bytes = Buffer.from(input)
    const s = Readable.from([...bytes].map(x=>Buffer.from([x])))
    const result = []
    for await (const item of toAntigravity(new Response(s), 'm', allowed)) result.push(item.response.candidates[0])
    return result
  }
  const frames = await decode(data,[{function:{name:'read_file'}}])
  assert.equal(frames[0].content.parts[0].text,'Xin chào')
  assert.deepEqual(frames[1].content.parts[0].functionCall,{ name:'read_file',args:{n:1} })
  assert.equal(frames[1].finishReason,'STOP')
  await assert.rejects(decode(data,[]))
  await assert.rejects(decode(event({content:'partial'}),[]))
})

test('loopback routing isolates credentials and rejects browser requests, inactive models and foreign paths', async t => {
  const google = [], hrx = [], events = []
  const native = async (host, method, path, headers, data) => {
    google.push({ host, key: headers.authorization, data: String(data) })
    const body = path.endsWith('fetchAvailableModels') ? original : { paidTier:{usesGcpTos:false} }
    return Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{statusCode:200,headers:{}})
  }
  const transport = async (url, opts) => {
    hrx.push({ url, headers: opts.headers, body: JSON.parse(opts.body), redirect:opts.redirect })
    return Response.json({choices:[{message:{content:'HRX_OK'},finish_reason:'stop'}]})
  }
  const server=createRelay({settings,rows,prefix:'/session',note:e=>events.push(e),native,transport})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections();server.close()})
  const uri='http://127.0.0.1:'+server.address().port
  const post=(op,body={},headers={})=>fetch(uri+'/session/v1internal:'+op,{method:'POST',headers:{authorization:'Bearer google-test-only',...headers},body:JSON.stringify(body)})
  assert.equal((await fetch(uri+'/v1internal:loadCodeAssist')).status,403)
  assert.equal((await post('loadCodeAssist',{}, {origin:'https://elsewhere.example'})).status,403)
  assert.equal((await post('generateContent',{model:rows[0].slug})).status,409)
  await (await post('loadCodeAssist')).json()
  const catalog=await (await post('fetchAvailableModels')).json()
  assert.equal(Object.keys(catalog.models).length,4)
  await (await post('generateContent',{model:'a'})).json()
  const envelope={model:rows[0].slug,project:'private-project',request:{contents:[{role:'user',parts:[{text:'HRX message'}]}]}}
  const res=await post('generateContent',envelope)
  assert.equal((await res.json()).response.candidates[0].content.parts[0].text,'HRX_OK')
  assert.equal((await post('generateContent',{model:'custom-hrx-api-removed'})).status,409)
  assert.deepEqual(google.map(x=>x.host),['cloudcode-pa.googleapis.com','daily-cloudcode-pa.googleapis.com','daily-cloudcode-pa.googleapis.com'])
  assert.ok(!JSON.stringify(google).includes('HRX message'))
  assert.ok(google.every(x=>x.key==='Bearer google-test-only'))
  assert.equal(hrx.length,1)
  assert.equal(hrx[0].url,settings.origin+'/chat/completions')
  assert.equal(hrx[0].headers.Authorization,'Bearer '+settings.key)
  assert.equal(hrx[0].redirect,'error')
  assert.ok(!JSON.stringify(hrx).includes('google-test-only'))
  assert.ok(!JSON.stringify(hrx).includes('private-project'))
  assert.ok(!JSON.stringify(events).includes('test-only'))
})
