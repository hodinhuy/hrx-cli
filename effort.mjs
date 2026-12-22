export const effortLevels = ['low', 'medium', 'high', 'xhigh', 'max']

export function effortOrigin(origin, level) {
  const root = origin.replace(/\/effort\/(?:low|medium|high|xhigh|max)(?=\/(?:antigravity\/)?v1$)/, '')
  if (!level) return root
  if (!effortLevels.includes(level) || !root.endsWith('/v1')) throw Error('Mức suy luận hoặc URL không hợp lệ.')
  return root.replace(/\/(?:antigravity\/)?v1$/, path => '/effort/' + level + path)
}

// Older HRX servers return a plain OpenAI catalogue, even with format=efforts.
// Only infer the GPT families already covered by the HRX gateway manifest.
export function readEfforts(rows, ids, result, legacyIDE = false) {
  const allowed = new Set(ids)
  for (const row of rows) {
    const id = row?.id
    if (!allowed.has(id)) continue
    let values = row.hrx_efforts
    if (values === undefined && Array.isArray(row.supported_reasoning_levels))
      values = row.supported_reasoning_levels.map(level => level?.effort ?? level)
    if (legacyIDE && values === undefined && /^gpt-6(?:-astra|-sol|-luna|\.1-(?:sol|terra)|\.2-(?:sol|astra)|\.3-astra)?$/i.test(id)) values = effortLevels
    if (!Array.isArray(values)) continue
    const levels = effortLevels.filter(level => values.includes(level))
    if (levels.length) result.set(id, levels)
  }
}

export function claudeCapabilities(id, levels) {
  // Preserve built-in detection for Claude. Custom _SUPPORTED_CAPABILITIES
  // disables any native capability not named explicitly.
  if (!levels || /(^|[/:])claude-/i.test(id) || !['low','medium','high'].every(v => levels.includes(v))) return
  return ['effort', ...['xhigh','max'].filter(v => levels.includes(v)).map(v => v + '_effort')].join(',')
}

export function piOptions(levels) {
  if (!levels?.length) return {}
  return { reasoning: true, thinkingLevelMap: Object.fromEntries(
    ['off','minimal', ...effortLevels].map(level => [level, levels.includes(level) ? level : null])
  ) }
}

// The existing HRX provider config uses the AI SDK provider/variants schema.
export function openCodeOptions(levels, wire, preferred) {
  const options = wire === 'responses' ? { store: false } : {}
  if (!levels?.length) return wire === 'responses' ? { options } : {}
  const field = wire === 'messages' ? 'effort' : 'reasoningEffort'
  if (levels.includes(preferred)) options[field] = preferred
  const variants = Object.fromEntries(levels.map(level => [level, { [field]: level }]))
  return { reasoning: true, ...(Object.keys(options).length ? { options } : {}), variants }
}
