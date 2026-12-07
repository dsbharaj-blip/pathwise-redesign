import {
  generateBiExportZip,
  type BiExportOptions,
  type ExportManifest,
  type ExportProgress,
} from './bi-export'
import type { RunResult, Scenario } from './projection'
import type { ExportWorkerResponse } from '../workers/export.worker'

let nextExportId = 1

export interface BiExportTaskHandle {
  promise: Promise<{ zipBytes: Uint8Array; manifest: ExportManifest }>
  cancel: () => void
}

/**
 * Runs BI ZIP bundle generation inside a dedicated Web Worker with streaming progress & cancellation.
 * Falls back cleanly to main-thread execution if Web Workers are unsupported in the environment.
 */
export function startBiExportWorkerTask(
  runResult: RunResult,
  scenarios: Scenario[],
  options: BiExportOptions,
  onProgress?: (p: ExportProgress) => void,
): BiExportTaskHandle {
  const exportId = nextExportId++
  let aborted = false
  let worker: Worker | null = null
  let rejectFn: ((reason?: unknown) => void) | null = null

  const cancel = () => {
    aborted = true
    if (worker) {
      try {
        worker.postMessage({ type: 'cancel', exportId })
        worker.terminate()
      } catch {}
      worker = null
    }
    if (rejectFn) {
      rejectFn(new DOMException('Export cancelled', 'AbortError'))
    }
  }

  const promise = new Promise<{ zipBytes: Uint8Array; manifest: ExportManifest }>((resolve, reject) => {
    rejectFn = reject
    if (typeof Worker !== 'undefined') {
      try {
        worker = new Worker(new URL('../workers/export.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = (event: MessageEvent<ExportWorkerResponse>) => {
          const msg = event.data
          if (msg.exportId !== exportId) return
          if (msg.type === 'progress') {
            onProgress?.(msg.progress)
          } else if (msg.type === 'complete') {
            worker?.terminate()
            worker = null
            resolve({ zipBytes: new Uint8Array(msg.zipBuffer), manifest: msg.manifest })
          } else if (msg.type === 'cancelled') {
            worker?.terminate()
            worker = null
            reject(new DOMException('Export cancelled', 'AbortError'))
          } else if (msg.type === 'error') {
            worker?.terminate()
            worker = null
            reject(new Error(msg.message))
          }
        }
        worker.onerror = () => {
          worker?.terminate()
          worker = null
          if (!aborted) {
            void generateBiExportZip(runResult, scenarios, options, {
              cancelled: () => aborted,
              progress: onProgress,
            })
              .then(resolve)
              .catch(reject)
          }
        }
        worker.postMessage({
          type: 'export',
          exportId,
          runResult,
          scenarios,
          options,
        })
        return
      } catch {
        worker = null
      }
    }

    void generateBiExportZip(runResult, scenarios, options, {
      cancelled: () => aborted,
      progress: onProgress,
    })
      .then(resolve)
      .catch(reject)
  })

  return { promise, cancel }
}
