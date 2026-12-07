import { analyzePrices, parsePriceCsv, type AnalyzedAsset } from '../lib/stock-analysis'

export type CsvWorkerRequest = {
  type: 'parse'
  requestId: number
  text: string
  format: 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD/MM/YYYY'
  name: string
  id: string
  riskFreeAnnualPct: number
}

export type CsvWorkerResponse =
  | { type: 'complete'; requestId: number; asset: AnalyzedAsset }
  | { type: 'error'; requestId: number; message: string }

const workerScope = self as unknown as Worker
const MAX_CSV_ROWS = 1_000_000

workerScope.onmessage = (event: MessageEvent<CsvWorkerRequest>) => {
  const msg = event.data
  if (msg.type !== 'parse') return

  try {
    // Hard row budget check to prevent memory exhaustion
    let newlines = 0
    for (let i = 0; i < msg.text.length; i++) {
      if (msg.text.charCodeAt(i) === 10) {
        newlines++
        if (newlines > MAX_CSV_ROWS) {
          throw new Error(`CSV exceeds maximum limit of ${MAX_CSV_ROWS.toLocaleString()} rows.`)
        }
      }
    }

    const parsed = parsePriceCsv(msg.text, msg.format, msg.name, msg.id)
    const analyzed: AnalyzedAsset = {
      ...analyzePrices({ id: msg.id, name: parsed.name, points: parsed.points }, msg.riskFreeAnnualPct),
      droppedRows: parsed.droppedRows,
    }
    workerScope.postMessage({
      type: 'complete',
      requestId: msg.requestId,
      asset: analyzed,
    } satisfies CsvWorkerResponse)
  } catch (err) {
    workerScope.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : 'Unable to parse CSV.',
    } satisfies CsvWorkerResponse)
  }
}
