import { randomUUID } from 'node:crypto'

function contentText(parts) {
  return parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('\n')
}

function nameOf(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw Error('Tên công cụ không hợp lệ.')
  return name
}

// Translate only the conversation. Do not copy account metadata, headers or project IDs.
export function toChat(model, envelope, effort) {
  const request = envelope.request ?? envelope
  const messages = []
  const pending = []
  let serial = 0
  const system = request.systemInstruction ?? request.system_instruction
  if (system?.parts?.length) messages.push({ role: 'system', content: contentText(system.parts) })
  for (const item of request.contents ?? []) {
    const parts = item.parts ?? []
    const text = contentText(parts)
    const calls = []
    const content = []
    for (const part of parts) {
      const call = part.functionCall ?? part.function_call
      const reply = part.functionResponse ?? part.function_response
      const inline = part.inlineData ?? part.inline_data
      if (call) {
        const name = nameOf(call.name)
        const id = 'call_hrx_' + (++serial)
        pending.push({ id, name, original: call.id })
        calls.push({ id, type: 'function', function: { name, arguments: JSON.stringify(call.args ?? {}) } })
      } else if (reply) {
        const index = pending.findIndex(c => (reply.id && c.original) ? reply.id === c.original : reply.name === c.name)
        if (index === -1) throw Error('Thiếu lệnh gọi công cụ tương ứng. Hãy mở cuộc trò chuyện mới.')
        const [ref] = pending.splice(index, 1)
        messages.push({ role: 'tool', tool_call_id: ref.id, content: JSON.stringify(reply.response ?? {}) })
      } else if (inline) {
        const mime = inline.mimeType ?? inline.mime_type
        if (!/^image\/(png|jpeg|webp|gif)$/.test(mime) || !/^[a-zA-Z0-9+/]+=*$/.test(inline.data))
          throw Error('Định dạng ảnh không hỗ trợ.')
        content.push({ type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + inline.data } })
      } else if (part.fileData || part.file_data) {
        throw Error('Hãy đính kèm ảnh trực tiếp thay vì tham chiếu tệp từ Google.')
      } else if (part.text && !part.thought) content.push({ type: 'text', text: part.text })
    }
    if (item.role === 'model' || item.role === 'assistant') {
      if (text || calls.length) messages.push({ role: 'assistant', content: text || null, ...(calls.length && { tool_calls: calls }) })
    } else if (content.length) {
      messages.push({ role: 'user', content: content.some(p => p.type === 'image_url') ? content : text })
    }
  }
  if (pending.length) throw Error('Công cụ chưa trả kết quả. Hãy mở cuộc trò chuyện mới.')
  const tools = new Map()
  for (const tool of request.tools ?? []) {
    for (const decl of tool.functionDeclarations ?? tool.function_declarations ?? []) {
      const name = nameOf(decl.name)
      const raw = decl.parametersJsonSchema ?? decl.parameters_json_schema ?? decl.parameters ?? { type: 'object', properties: {} }
      const parameters = schema(raw)
      tools.set(name, { type: 'function', function: { name, description: decl.description ?? '', parameters } })
    }
  }
  const body = { model, messages, ...(effort && { reasoning_effort: effort }) }
  const mode = request.toolConfig?.functionCallingConfig?.mode
  if (tools.size && mode !== 'NONE') body.tools = [...tools.values()]
  if (body.tools && mode === 'ANY') body.tool_choice = 'required'
  return body
}

// Gemini encodes 64-bit size bounds as strings. JSON Schema expects integers.
function schema(input) {
  if (!input || typeof input !== 'object') return input
  const out = { ...input }
  if (typeof out.type === 'string') out.type = out.type.toLowerCase()
  if (out.type === 'object' || out.properties)
    out.properties = Object.fromEntries(Object.entries(out.properties ?? {}).map(([k, value]) => [k, schema(value)]))
  if (out.items) out.items = schema(out.items)
  for (const k of ['anyOf', 'allOf', 'oneOf']) if (Array.isArray(out[k])) out[k] = out[k].map(schema)
  for (const k of ['minLength','maxLength','minItems','maxItems','minProperties','maxProperties']) {
    if (typeof out[k] === 'string' && /^\d+$/.test(out[k])) out[k] = Number(out[k])
  }
  return out
}

async function* chatFrames(response) {
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('HRX trả HTTP ' + response.status)
  }
  if (response.headers.get('content-type')?.includes('application/json')) {
    const obj = await response.json()
    const choice = obj.choices?.[0]
    if (!choice?.message) throw Error('Phản hồi HRX không hợp lệ.')
    yield { choices: [{ ...choice, delta: choice.message }], usage: obj.usage }
    return
  }
  const decoder = new TextDecoder()
  let pending = ''
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true })
    const lines = pending.split('\n')
    pending = lines.pop()
    if (pending.length > 8 * 1024 * 1024) throw Error('Dữ liệu HRX quá dài.')
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      if (data) yield JSON.parse(data)
    }
  }
}

export async function* toAntigravity(response, modelId, tools = []) {
  const responseId = randomUUID()
  const calls = new Map()
  let finish, usage, hasText = false, size = 0
  const packet = (parts, final) => ({
    response: {
      responseId, modelVersion: modelId,
      candidates: [{ index: 0, content: { role: 'model', parts }, ...(final && { finishReason: finish === 'length' ? 'MAX_TOKENS' : 'STOP' }) }],
      ...(final && usage && { usageMetadata: {
        promptTokenCount: usage.prompt_tokens, candidatesTokenCount: usage.completion_tokens, totalTokenCount: usage.total_tokens,
      } }),
    },
  })
  for await (const event of chatFrames(response)) {
    if (event.error) throw Error('HRX báo lỗi trong luồng.')
    usage = event.usage ?? usage
    const choice = event.choices?.[0]
    if (!choice) continue
    const delta = choice.delta ?? {}
    if (delta.content) {
      hasText = true
      yield packet([{ text: delta.content }], false)
    }
    for (const [i, part] of (delta.tool_calls ?? []).entries()) {
      const index = part.index ?? i
      const item = calls.get(index) ?? { name: '', args: '' }
      item.name += part.function?.name ?? ''
      item.args += part.function?.arguments ?? ''
      size += (part.function?.arguments ?? '').length
      if (size > 8 * 1024 * 1024 || calls.size > 128) throw Error('Lệnh gọi công cụ quá dài.')
      calls.set(index, item)
    }
    finish = choice.finish_reason ?? finish
  }
  if (!['stop', 'length', 'tool_calls'].includes(finish) || (!hasText && !calls.size))
    throw Error('HRX kết thúc luồng không đầy đủ.')
  if (calls.size && finish === 'length') throw Error('Lệnh gọi công cụ chưa đầy đủ.')
  const parts = [...calls.values()].map(c => {
    if (!tools.some(t => t.function.name === c.name)) throw Error('Công cụ không có trong yêu cầu.')
    const args = JSON.parse(c.args || '{}')
    if (!args || Array.isArray(args) || typeof args !== 'object') throw Error('Tham số công cụ không hợp lệ.')
    return { functionCall: { name: c.name, args } }
  })
  yield packet(parts, true)
}
