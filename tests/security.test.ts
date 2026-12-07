import { describe, it, expect, beforeEach } from 'vitest'
import { parseSafeJson, sanitizeJsonValue, MAX_JSON_IMPORT_BYTES } from '../lib/security'
import { formatCsvCell } from '../lib/bi-export'
import { GET as getPrices, __clearPriceLookupCache } from '../app/api/prices/route'

describe('Phase 5 — Security Hardening Suite', () => {
  beforeEach(() => {
    __clearPriceLookupCache()
  })

  it('strips __proto__, constructor, and prototype keys to prevent prototype pollution', () => {
    const raw = '{"safe": 42, "__proto__": {"polluted": true}, "nested": {"constructor": {"x": 1}, "prototype": {"y": 2}, "ok": "yes"}}'
    const clean = parseSafeJson(raw) as Record<string, unknown>
    expect(clean.safe).toBe(42)
    expect(Object.prototype.hasOwnProperty.call(clean, '__proto__')).toBe(false)
    expect((clean as any).polluted).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(clean.nested, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(clean.nested, 'prototype')).toBe(false)
    expect((clean.nested as any).ok).toBe('yes')
    expect(({} as any).polluted).toBeUndefined()
  })

  it('rejects JSON files larger than 1 MB and deep nesting DOS payloads', () => {
    const oversized = JSON.stringify({ data: 'x'.repeat(MAX_JSON_IMPORT_BYTES + 100) })
    expect(() => parseSafeJson(oversized)).toThrow(/exceeds/i)

    let deep: Record<string, unknown> = { a: 1 }
    for (let i = 0; i < 30; i++) deep = { next: deep }
    expect(() => sanitizeJsonValue(deep)).toThrow(/depth/i)
  })

  it('blocks SSRF / path-traversal / invalid ticker patterns on /api/prices', async () => {
    process.env.ALPHAVANTAGE_API_KEY = 'test-key'
    const badTickers = [
      'http://169.254.169.254/latest/meta-data/',
      '../../etc/passwd',
      'AAPL&apikey=steal',
      '<script>alert(1)</script>',
      'TOOLONGTICKER123',
    ]
    for (const sym of badTickers) {
      const req = new Request(`http://localhost:3000/api/prices?symbol=${encodeURIComponent(sym)}`, {
        headers: { 'x-forwarded-for': '192.0.2.10' },
      })
      const res = await getPrices(req)
      expect(res.status).toBe(400)
    }
  })

  it('neutralizes CSV formula-injection payloads across dangerous leading characters', () => {
    const payloads = [
      '=cmd|"/C calc"!A0',
      '+SUM(A1:A2)',
      '-1+1|calc',
      '@SUM(1+1)',
      '\t=IMPORTXML(...)',
      '\r=HYPERLINK("https://evil.example")',
    ]
    for (const p of payloads) {
      const cell = formatCsvCell(p)
      expect(cell.startsWith("'") || cell.startsWith("\"'")).toBe(true)
    }
  })
})
