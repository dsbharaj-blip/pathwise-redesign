import { describe, expect, it } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'
import Papa from 'papaparse'
import {
  BI_SCHEMA_VERSION,
  DATA_DICTIONARY,
  estimateExportRowCounts,
  formatCsvCell,
  generateBiExportZip,
  sha256Hex,
  type ExportManifest,
} from '../lib/bi-export'
import {
  generateAssetComparisonCsv,
  generatePowerBiTableauDistributionCsv,
  generatePowerBiTableauTimeSeriesCsv,
} from '../lib/export-utils'
import { analyzePrices } from '../lib/stock-analysis'
import { runSimulationEngine, type GlobalSettings, type Scenario } from '../lib/projection'

const sampleScenarios: Scenario[] = [
  {
    id: 'sc-core',
    name: '=cmd|test!Core Growth', // Also tests CWE-1236 formula neutralization
    startingBalance: 50000,
    annualContribution: 12000,
    contributionGrowthPct: 2,
    accumulationYears: 10,
    withdrawalYears: 5,
    annualWithdrawalToday: 18000,
    expectedReturnPct: 7.5,
    volatilityPct: 14,
    annualFeePct: 0.25,
    distribution: 'lognormal',
    degreesOfFreedom: 5,
  },
  {
    id: 'sc-fat',
    name: '+Bull & Crisis "2026"',
    startingBalance: 100000,
    annualContribution: 0,
    contributionGrowthPct: 0,
    accumulationYears: 5,
    withdrawalYears: 5,
    annualWithdrawalToday: 6000,
    expectedReturnPct: 6,
    volatilityPct: 18,
    annualFeePct: 0.4,
    distribution: 'student-t',
    degreesOfFreedom: 4,
  },
]

const sampleSettings: GlobalSettings = {
  simulations: 10000,
  seed: 20260301,
  inflationMeanPct: 2.5,
  inflationVolPct: 1.0,
  targetToday: 250000,
  currency: 'USD',
  inflationAdjusted: true,
  projectionStartDate: '2026-01-15',
  samplePathCount: 15,
}

function parseCsvRows(csvText: string): Record<string, string>[] {
  const clean = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText
  const parsed = Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: true,
  })
  expect(parsed.errors).toEqual([])
  return parsed.data
}

describe('BI ZIP Export & Star-Schema Integrity', () => {
  it('generates all 6 BI CSVs + data_dictionary + manifest.json with valid SHA-256 & exact Float64 round-trips', async () => {
    const runResult = await runSimulationEngine(
      { scenarios: sampleScenarios, settings: sampleSettings },
      1,
      { cancelled: () => false, progress: () => {} },
    )

    const { zipBytes, manifest } = await generateBiExportZip(runResult, sampleScenarios, {
      includeBom: false,
      projectionStartDate: '2026-01-15',
      samplePathsPerScenario: 10,
      compressLevel: 1,
    })

    const unpacked = unzipSync(zipBytes)
    const filenames = Object.keys(unpacked)
    expect(filenames.sort()).toEqual([
      'data_dictionary.csv',
      'manifest.json',
      'pathwise_path_outcomes.csv',
      'pathwise_percentile_grid.csv',
      'pathwise_run_metadata.csv',
      'pathwise_sample_paths.csv',
      'pathwise_scenarios.csv',
      'pathwise_timeseries.csv',
    ])

    // Verify manifest JSON matches extracted bytes & SHA-256 digests
    const parsedManifest = JSON.parse(strFromU8(unpacked['manifest.json'])) as ExportManifest
    expect(parsedManifest.schema_version).toBe(BI_SCHEMA_VERSION)
    expect(parsedManifest.include_bom).toBe(false)
    expect(parsedManifest.projection_start_date).toBe('2026-01-15')
    expect(parsedManifest.files.length).toBe(7)

    for (const entry of parsedManifest.files) {
      const fileBytes = unpacked[entry.filename]
      expect(fileBytes).toBeDefined()
      expect(fileBytes.byteLength).toBe(entry.bytes)
      // Must NOT start with UTF-8 BOM when includeBom=false
      expect(fileBytes[0] === 0xef && fileBytes[1] === 0xbb && fileBytes[2] === 0xbf).toBe(false)
      const actualSha = await sha256Hex(fileBytes)
      expect(actualSha).toBe(entry.sha256)
    }

    // Verify every CSV has lowercase snake_case headers & exact row counts
    const totalYears = runResult.scenarios.reduce((acc, s) => acc + s.horizon + 1, 0) // (15+1)+(10+1) = 27
    const tsRows = parseCsvRows(strFromU8(unpacked['pathwise_timeseries.csv']))
    expect(tsRows.length).toBe(totalYears)
    expect(Object.keys(tsRows[0]).every(h => /^[a-z0-9_]+$/.test(h))).toBe(true)

    const gridRows = parseCsvRows(strFromU8(unpacked['pathwise_percentile_grid.csv']))
    expect(gridRows.length).toBe(totalYears * 101)

    const outcomeRows = parseCsvRows(strFromU8(unpacked['pathwise_path_outcomes.csv']))
    expect(outcomeRows.length).toBe(sampleSettings.simulations * sampleScenarios.length)

    const sampleRows = parseCsvRows(strFromU8(unpacked['pathwise_sample_paths.csv']))
    expect(sampleRows.length).toBe(10 * (15 + 1) + 10 * (10 + 1))

    const scenarioRows = parseCsvRows(strFromU8(unpacked['pathwise_scenarios.csv']))
    expect(scenarioRows.length).toBe(2)

    const metadataRows = parseCsvRows(strFromU8(unpacked['pathwise_run_metadata.csv']))
    expect(metadataRows.length).toBe(1)
    expect(metadataRows[0].seed).toBe(String(sampleSettings.seed))

    const dictRows = parseCsvRows(strFromU8(unpacked['data_dictionary.csv']))
    expect(dictRows.length).toBe(DATA_DICTIONARY.length)

    // Verify exact bit-for-bit Float64 equality against RunResult
    const res0 = runResult.scenarios[0]
    const sc0TsLast = tsRows.find(r => r.scenario_id === res0.scenarioId && Number(r.year) === res0.horizon)!
    expect(Number(sc0TsLast.nominal_p50)).toBe(res0.nominal.p50[res0.horizon])
    expect(Number(sc0TsLast.real_p50)).toBe(res0.real.p50[res0.horizon])
    expect(Number(sc0TsLast.nominal_mean)).toBe(res0.nominal.mean[res0.horizon])
    expect(Number(sc0TsLast.real_p50_ci_low)).toBe(res0.realStats.p50CiLow[res0.horizon])
    expect(Number(sc0TsLast.real_p50_ci_high)).toBe(res0.realStats.p50CiHigh[res0.horizon])

    // Verify recomputed summary stats from pathwise_path_outcomes match RunResult
    const sc0Outcomes = outcomeRows.filter(r => r.scenario_id === res0.scenarioId)
    expect(sc0Outcomes.length).toBe(sampleSettings.simulations)
    for (let i = 0; i < sc0Outcomes.length; i++) {
      expect(Number(sc0Outcomes[i].final_nominal)).toBe(res0.finalNominal[i])
      expect(Number(sc0Outcomes[i].final_real)).toBe(res0.finalReal[i])
      expect(Number(sc0Outcomes[i].annualized_twr)).toBe(res0.annualizedTWR[i])
      expect(Number(sc0Outcomes[i].max_drawdown_tw)).toBe(res0.maxDrawdownTW[i])
    }
    const recomputedDepletionProb =
      sc0Outcomes.reduce((acc, r) => acc + Number(r.depleted_flag), 0) / sc0Outcomes.length
    expect(recomputedDepletionProb).toBe(res0.probDepletion)

    const recomputedTargetProb =
      sc0Outcomes.reduce((acc, r) => acc + Number(r.target_reached_flag), 0) / sc0Outcomes.length
    expect(recomputedTargetProb).toBe(res0.probTargetReached)

    // Verify CWE-1236 formula injection neutralization
    expect(scenarioRows[0].scenario_name.startsWith("'=cmd")).toBe(true)
    expect(scenarioRows[1].scenario_name.startsWith("'+Bull")).toBe(true)
  })

  it('supports optional UTF-8 BOM when enabled and flags Excel 1,048,576 row overflow', async () => {
    const runResult = await runSimulationEngine(
      { scenarios: sampleScenarios, settings: sampleSettings },
      2,
      { cancelled: () => false, progress: () => {} },
    )

    const { zipBytes } = await generateBiExportZip(runResult, sampleScenarios, {
      includeBom: true,
      outcomeMaxPathsPerScenario: 100,
    })

    const unpacked = unzipSync(zipBytes)
    const tsBytes = unpacked['pathwise_timeseries.csv']
    expect(tsBytes[0]).toBe(0xef)
    expect(tsBytes[1]).toBe(0xbb)
    expect(tsBytes[2]).toBe(0xbf)

    const outcomeRows = parseCsvRows(strFromU8(unpacked['pathwise_path_outcomes.csv']))
    expect(outcomeRows.length).toBe(200) // 100 sampled paths * 2 scenarios

    // Excel row limit estimate check with large run metadata mock (100k x 2 scenarios + grid > 1.048M rows across tables or 6 scenarios x 100k)
    const largeRunMock = {
      ...runResult,
      simulations: 100_000 as GlobalSettings['simulations'],
      scenarios: Array.from({ length: 12 }, (_, idx) => ({
        ...runResult.scenarios[idx % 2],
        finalNominal: new Float64Array(100_000),
      })),
    }
    const bigEst = estimateExportRowCounts(largeRunMock, { outcomeMaxPathsPerScenario: 'all' })
    expect(bigEst.exceedsExcelLimit).toBe(true)
  })

  it('cancels cleanly when Abort signal triggers', async () => {
    const runResult = await runSimulationEngine(
      { scenarios: sampleScenarios, settings: sampleSettings },
      3,
      { cancelled: () => false, progress: () => {} },
    )

    await expect(
      generateBiExportZip(runResult, sampleScenarios, {}, { cancelled: () => true }),
    ).rejects.toThrow(/cancelled/i)
  })

  it('neutralizes formula prefixes in formatCsvCell and legacy single-file export helpers', async () => {
    expect(formatCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(formatCsvCell('+1+1')).toBe("'+1+1")
    expect(formatCsvCell('-100')).toBe("'-100")
    expect(formatCsvCell('@cmd')).toBe("'@cmd")
    expect(formatCsvCell('\tfoo')).toBe("'\tfoo")
    expect(formatCsvCell(-0)).toBe('0')

    const runResult = await runSimulationEngine(
      { scenarios: sampleScenarios, settings: sampleSettings },
      4,
      { cancelled: () => false, progress: () => {} },
    )

    const tsCsv = generatePowerBiTableauTimeSeriesCsv(runResult, sampleScenarios, '2026-01-01')
    const tsParsed = parseCsvRows(tsCsv)
    expect(tsParsed[0].scenario_name.startsWith("'=cmd")).toBe(true)

    const distCsv = generatePowerBiTableauDistributionCsv(runResult, sampleScenarios, 50)
    const distParsed = parseCsvRows(distCsv)
    expect(distParsed.length).toBe(100)

    const analyzed = analyzePrices({
      id: 'a1',
      name: '=IMPORTXML("http://evil")',
      points: [
        { date: '2024-01-01', close: 100 },
        { date: '2024-02-01', close: 105 },
        { date: '2024-03-01', close: 103 },
      ],
    })
    const assetCsv = generateAssetComparisonCsv([analyzed])
    const assetParsed = parseCsvRows(assetCsv)
    expect(assetParsed[0].asset_name.startsWith("'=IMPORTXML")).toBe(true)
  })
})
