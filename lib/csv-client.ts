import { analyzePrices, parsePriceCsv, type AnalyzedAsset } from './stock-analysis'
import type { CsvWorkerResponse } from '../workers/csv.worker'

export const MAX_CSV_UPLOAD_BYTES = 50 * 1024 * 1024 // 50 MB
export const MAX_CSV_ROWS = 1_000_000

let nextCsvRequestId = 1

export function parseCsvWorkerTask(params: {
  text: string
  format: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY'
  name: string
  id: string
  riskFreeAnnualPct: number
}): Promise<AnalyzedAsset> {
  const byteLength = new TextEncoder().encode(params.text).byteLength
  if (byteLength > MAX_CSV_UPLOAD_BYTES) {
    return Promise.reject(new Error('CSV content exceeds 50 MB size limit.'))
  }

  const requestId = nextCsvRequestId++
  const runFallback = () => {
    let newlines = 0
    for (let i = 0; i < params.text.length; i++) {
      if (params.text.charCodeAt(i) === 10 && ++newlines > MAX_CSV_ROWS) {
        throw new Error(`CSV exceeds maximum limit of ${MAX_CSV_ROWS.toLocaleString()} rows.`)
      }
    }
    const parsed = parsePriceCsv(params.text, params.format, params.name, params.id)
    return {
      ...analyzePrices({ id: params.id, name: parsed.name, points: parsed.points }, params.riskFreeAnnualPct),
      droppedRows: parsed.droppedRows,
    }
  }

  return new Promise<AnalyzedAsset>((resolve, reject) => {
    if (typeof Worker !== 'undefined') {
      try {
        const worker = new Worker(new URL('../workers/csv.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = (event: MessageEvent<CsvWorkerResponse>) => {
          const msg = event.data
          if (msg.requestId !== requestId) return
          worker.terminate()
          if (msg.type === 'complete') resolve(msg.asset)
          else reject(new Error(msg.message))
        }
        worker.onerror = () => {
          worker.terminate()
          try {
            resolve(runFallback())
          } catch (err) {
            reject(err)
          }
        }
        worker.postMessage({
          type: 'parse',
          requestId,
          ...params,
        })
        return
      } catch {
        // Fallback below
      }
    }

    try {
      resolve(runFallback())
    } catch (err) {
      reject(err)
    }
  })
}
