const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_NESTING_DEPTH = 24
export const MAX_JSON_IMPORT_BYTES = 1024 * 1024 // 1 MB hard limit

/**
 * Recursively clones parsed JSON while stripping prototype-pollution keys
 * and enforcing a strict nesting depth bound.
 */
export function sanitizeJsonValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_NESTING_DEPTH) {
    throw new Error('JSON nesting depth limit exceeded.')
  }
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(item => sanitizeJsonValue(item, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(key)) continue
      out[key] = sanitizeJsonValue((value as Record<string, unknown>)[key], depth + 1)
    }
    return out
  }
  return undefined
}

/**
 * Parses JSON text safely with byte-size limit and prototype-pollution sanitization.
 */
export function parseSafeJson(rawText: string, maxBytes = MAX_JSON_IMPORT_BYTES): unknown {
  const byteLength = new TextEncoder().encode(rawText).byteLength
  if (byteLength > maxBytes) {
    throw new Error(`JSON payload exceeds ${(maxBytes / 1024 / 1024).toFixed(1)} MB limit.`)
  }
  const parsed = JSON.parse(rawText)
  return sanitizeJsonValue(parsed)
}
