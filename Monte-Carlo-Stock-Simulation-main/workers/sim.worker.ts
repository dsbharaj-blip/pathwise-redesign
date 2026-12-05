import { runSimulationEngine, type EngineCallbacks } from '../lib/projection'
import type { GlobalSettings, Scenario } from '../lib/projection'

type WorkerRequest = { type: 'run'; runId: number; settings: GlobalSettings; scenarios: Scenario[] } | { type: 'cancel'; runId: number }
const cancelledRuns = new Set<number>()
const workerScope = self as unknown as Worker

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const message = event.data
  if (message.type === 'cancel') {
    cancelledRuns.add(message.runId)
    return
  }
  cancelledRuns.delete(message.runId)
  const callbacks: EngineCallbacks = {
    cancelled: () => cancelledRuns.has(message.runId),
    progress: progress => workerScope.postMessage({ type: 'progress', runId: message.runId, ...progress }),
  }
  void runSimulationEngine({ scenarios: message.scenarios, settings: message.settings }, message.runId, callbacks).then(result => {
    if (cancelledRuns.has(message.runId)) return
    const transfer: Transferable[] = []
    for (const scenario of result.scenarios) transfer.push(scenario.finalNominal.buffer, scenario.finalReal.buffer, scenario.depletionYears.buffer)
    workerScope.postMessage({ type: 'complete', runId: message.runId, result }, transfer)
  }).catch(error => {
    if (error instanceof DOMException && error.name === 'AbortError') workerScope.postMessage({ type: 'cancelled', runId: message.runId })
    else workerScope.postMessage({ type: 'error', runId: message.runId, message: error instanceof Error ? error.message : 'Simulation failed.' })
  })
}
