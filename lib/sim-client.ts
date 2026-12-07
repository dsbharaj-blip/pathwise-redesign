import {
  runSimulationEngine,
  type EngineProgress,
  type GlobalSettings,
  type RunResult,
  type Scenario,
} from './projection'

export interface SimulationTaskHandle {
  promise: Promise<RunResult>
  cancel: () => void
}

type WorkerCompleteMessage = {
  type: 'progress'
  runId: number
} & EngineProgress

type WorkerMessage =
  | WorkerCompleteMessage
  | { type: 'complete'; runId: number; result: RunResult }
  | { type: 'cancelled'; runId: number }
  | { type: 'error'; runId: number; message: string }

/**
 * Executes Monte Carlo simulation inside workers/sim.worker.ts with zero-copy transferable Float64 buffers.
 * Automatically cancels/terminates stale workers on abort or falls back cleanly when Web Workers are unavailable.
 */
export function startSimulationWorkerTask(
  input: { scenarios: Scenario[]; settings: GlobalSettings },
  runId: number,
  onProgress?: (progress: EngineProgress) => void,
): SimulationTaskHandle {
  let aborted = false
  let worker: Worker | null = null
  let rejectFn: ((reason?: unknown) => void) | null = null

  const cancel = () => {
    aborted = true
    if (worker) {
      try {
        worker.postMessage({ type: 'cancel', runId })
        worker.terminate()
      } catch {}
      worker = null
    }
    if (rejectFn) {
      rejectFn(new DOMException('Simulation aborted', 'AbortError'))
    }
  }

  const runFallback = () =>
    runSimulationEngine(input, runId, {
      cancelled: () => aborted,
      progress: onProgress ?? (() => {}),
    })

  const promise = new Promise<RunResult>((resolve, reject) => {
    rejectFn = reject
    if (typeof Worker !== 'undefined') {
      try {
        worker = new Worker(new URL('../workers/sim.worker.ts', import.meta.url), { type: 'module' })
        worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
          const msg = event.data
          if (msg.runId !== runId) return
          if (msg.type === 'progress') {
            onProgress?.({
              scenarioIndex: msg.scenarioIndex,
              completedPaths: msg.completedPaths,
              totalPaths: msg.totalPaths,
            })
          } else if (msg.type === 'complete') {
            worker?.terminate()
            worker = null
            resolve(msg.result)
          } else if (msg.type === 'cancelled') {
            worker?.terminate()
            worker = null
            reject(new DOMException('Simulation aborted', 'AbortError'))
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
            void runFallback().then(resolve).catch(reject)
          }
        }
        worker.postMessage({
          type: 'run',
          runId,
          scenarios: input.scenarios,
          settings: input.settings,
        })
        return
      } catch {
        worker = null
      }
    }

    void runFallback().then(resolve).catch(reject)
  })

  return { promise, cancel }
}
