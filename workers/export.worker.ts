import {
  generateBiExportZip,
  type BiExportOptions,
  type ExportManifest,
  type ExportProgress,
} from '../lib/bi-export'
import type { RunResult, Scenario } from '../lib/projection'

export type ExportWorkerRequest =
  | {
      type: 'export'
      exportId: number
      runResult: RunResult
      scenarios: Scenario[]
      options: BiExportOptions
    }
  | {
      type: 'cancel'
      exportId: number
    }

export type ExportWorkerResponse =
  | { type: 'progress'; exportId: number; progress: ExportProgress }
  | { type: 'complete'; exportId: number; zipBuffer: ArrayBuffer; manifest: ExportManifest }
  | { type: 'cancelled'; exportId: number }
  | { type: 'error'; exportId: number; message: string }

const cancelledExports = new Set<number>()
const workerScope = self as unknown as Worker

workerScope.onmessage = (event: MessageEvent<ExportWorkerRequest>) => {
  const message = event.data
  if (message.type === 'cancel') {
    cancelledExports.add(message.exportId)
    return
  }

  cancelledExports.delete(message.exportId)
  void generateBiExportZip(message.runResult, message.scenarios, message.options, {
    cancelled: () => cancelledExports.has(message.exportId),
    progress: progress =>
      workerScope.postMessage({
        type: 'progress',
        exportId: message.exportId,
        progress,
      } satisfies ExportWorkerResponse),
  })
    .then(({ zipBytes, manifest }) => {
      if (cancelledExports.has(message.exportId)) return
      const transferable =
        zipBytes.byteOffset === 0 && zipBytes.byteLength === zipBytes.buffer.byteLength
          ? (zipBytes.buffer as ArrayBuffer)
          : zipBytes.slice().buffer
      workerScope.postMessage(
        {
          type: 'complete',
          exportId: message.exportId,
          zipBuffer: transferable,
          manifest,
        } satisfies ExportWorkerResponse,
        [transferable],
      )
    })
    .catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') {
        workerScope.postMessage({ type: 'cancelled', exportId: message.exportId } satisfies ExportWorkerResponse)
      } else {
        workerScope.postMessage({
          type: 'error',
          exportId: message.exportId,
          message: error instanceof Error ? error.message : 'ZIP export failed.',
        } satisfies ExportWorkerResponse)
      }
    })
}
