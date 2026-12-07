import { formatCsvCell, formatCsvRow, formatExactFloat } from './bi-export'
import type { RunResult, Scenario } from './projection'
import type { AnalyzedAsset } from './stock-analysis'

/**
 * Downloads a string content as a CSV file in the browser.
 * Optional UTF-8 BOM can be enabled for legacy Excel compatibility; defaults to UTF-8 without BOM.
 */
export function downloadCsvFile(filename: string, csvContent: string, includeBom = false) {
  const parts = includeBom ? ['\uFEFF', csvContent] : [csvContent]
  const blob = new Blob(parts, { type: 'text/csv;charset=utf-8;' })
  downloadBlobFile(filename.endsWith('.csv') ? filename : `${filename}.csv`, blob)
}

export function downloadBlobFile(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Generates a tidy, exact Float64 CSV for PowerBI and Tableau with CWE-1236 formula neutralization.
 */
export function generatePowerBiTableauTimeSeriesCsv(
  runResult: RunResult,
  scenarios: Scenario[],
  projectionStartDate?: string,
): string {
  const startCalYear =
    projectionStartDate && /^\d{4}/.test(projectionStartDate)
      ? Number(projectionStartDate.slice(0, 4))
      : new Date().getFullYear()

  const headers = [
    'scenario_id',
    'scenario_name',
    'distribution_model',
    'year',
    'calendar_year',
    'portfolio_phase',
    'nominal_p10',
    'nominal_p25',
    'nominal_p50',
    'nominal_p75',
    'nominal_p90',
    'nominal_mean',
    'real_p10',
    'real_p25',
    'real_p50',
    'real_p75',
    'real_p90',
    'real_mean',
    'cpi_price_index',
    'expected_return_pct',
    'volatility_pct',
    'annual_fee_pct',
    'starting_balance',
    'cum_contributed_nominal',
    'cum_contributed_real',
    'target_today',
    'depletion_risk_pct',
  ]

  const rows: string[] = [headers.join(',')]

  for (const scenarioResult of runResult.scenarios) {
    const scenario = scenarios.find(s => s.id === scenarioResult.scenarioId)
    const name = scenario?.name || scenarioResult.scenarioId
    const distribution = scenario?.distribution || 'lognormal'
    const expectedReturn = scenario?.expectedReturnPct ?? 7
    const volatility = scenario?.volatilityPct ?? 15
    const fee = scenario?.annualFeePct ?? 0
    const startBalance = scenario?.startingBalance ?? 0
    const target = runResult.settings.targetToday ?? null

    for (let yr = 0; yr <= scenarioResult.horizon; yr++) {
      const calYear = startCalYear + yr
      const phase = yr <= (scenario?.accumulationYears ?? scenarioResult.horizon) ? 'Accumulation' : 'Withdrawal'
      const depletionRiskPct = (scenarioResult.depletionRiskByYear[yr] ?? 0) * 100

      rows.push(
        formatCsvRow([
          scenarioResult.scenarioId,
          name,
          distribution,
          yr,
          calYear,
          phase,
          formatExactFloat(scenarioResult.nominal.p10[yr] ?? 0),
          formatExactFloat(scenarioResult.nominal.p25[yr] ?? 0),
          formatExactFloat(scenarioResult.nominal.p50[yr] ?? 0),
          formatExactFloat(scenarioResult.nominal.p75[yr] ?? 0),
          formatExactFloat(scenarioResult.nominal.p90[yr] ?? 0),
          formatExactFloat(scenarioResult.nominal.mean[yr] ?? 0),
          formatExactFloat(scenarioResult.real.p10[yr] ?? 0),
          formatExactFloat(scenarioResult.real.p25[yr] ?? 0),
          formatExactFloat(scenarioResult.real.p50[yr] ?? 0),
          formatExactFloat(scenarioResult.real.p75[yr] ?? 0),
          formatExactFloat(scenarioResult.real.p90[yr] ?? 0),
          formatExactFloat(scenarioResult.real.mean[yr] ?? 0),
          formatExactFloat(scenarioResult.cpiMedian[yr] ?? 1),
          formatExactFloat(expectedReturn),
          formatExactFloat(volatility),
          formatExactFloat(fee),
          formatExactFloat(startBalance),
          formatExactFloat(scenarioResult.cumContribNominalByYear[yr] ?? scenarioResult.totalContributedNominal),
          formatExactFloat(scenarioResult.cumContribRealMeanByYear[yr] ?? scenarioResult.totalContributedReal),
          target !== null ? formatExactFloat(target) : null,
          formatExactFloat(depletionRiskPct),
        ]),
      )
    }
  }

  return rows.join('\r\n') + '\r\n'
}

/**
 * Generates raw outcome sample distribution CSV for PowerBI & Tableau boxplots / histograms.
 */
export function generatePowerBiTableauDistributionCsv(
  runResult: RunResult,
  scenarios: Scenario[],
  maxRows = 10000,
): string {
  const headers = [
    'path_index',
    'scenario_id',
    'scenario_name',
    'horizon_years',
    'final_nominal_value',
    'final_real_value',
    'annualized_twr',
    'max_drawdown_tw',
    'target_reached_flag',
    'depleted_flag',
    'depletion_year',
  ]

  const rows: string[] = [headers.join(',')]
  const target = runResult.settings.targetToday ?? 0
  const useReal = runResult.settings.inflationAdjusted

  for (const scenarioResult of runResult.scenarios) {
    const scenario = scenarios.find(s => s.id === scenarioResult.scenarioId)
    const name = scenario?.name || scenarioResult.scenarioId
    const finalNom = scenarioResult.finalNominal
    const finalReal = scenarioResult.finalReal
    const depYears = scenarioResult.depletionYears
    const take = Math.min(finalNom.length, maxRows)
    const stride = take < finalNom.length ? finalNom.length / take : 1

    for (let k = 0; k < take; k++) {
      const i = Math.min(finalNom.length - 1, Math.floor(k * stride))
      const nomVal = finalNom[i]
      const realVal = finalReal[i]
      const depYear = depYears ? depYears[i] : 0
      const reachedTarget = target > 0 ? ((useReal ? realVal : nomVal) >= target ? 1 : 0) : null
      const isDepleted = depYear > 0 ? 1 : 0

      rows.push(
        formatCsvRow([
          i,
          scenarioResult.scenarioId,
          name,
          scenarioResult.horizon,
          formatExactFloat(nomVal),
          formatExactFloat(realVal),
          formatExactFloat(scenarioResult.annualizedTWR[i] ?? 0),
          formatExactFloat(scenarioResult.maxDrawdownTW[i] ?? 0),
          reachedTarget,
          isDepleted,
          depYear,
        ]),
      )
    }
  }

  return rows.join('\r\n') + '\r\n'
}

/**
 * Generates an institutional CSV for loaded assets in the Asset Analysis workspace with CWE-1236 formula protection.
 */
export function generateAssetComparisonCsv(assets: AnalyzedAsset[]): string {
  const headers = [
    'asset_name',
    'frequency',
    'observations_count',
    'date_range',
    'cagr_pct',
    'annualized_volatility_pct',
    'best_period_pct',
    'worst_period_pct',
    'positive_periods_pct',
    'maximum_drawdown_pct',
    'current_drawdown_pct',
    'drawdown_start',
    'drawdown_trough',
    'drawdown_recovery',
    'sharpe_ratio',
    'sortino_ratio',
    'calmar_ratio',
    'historical_var_95_pct',
    'expected_shortfall_cvar_95_pct',
    'skewness',
    'excess_kurtosis',
  ]

  const rows: string[] = [headers.join(',')]

  for (const asset of assets) {
    const s = asset.stats
    const dateRange = asset.points.length
      ? `${asset.points[0].date} to ${asset.points[asset.points.length - 1].date}`
      : 'N/A'
    rows.push(
      formatCsvRow([
        asset.name,
        asset.frequency,
        asset.points.length,
        dateRange,
        formatExactFloat(s.cagr * 100),
        formatExactFloat(s.volatility * 100),
        formatExactFloat(s.bestPeriod * 100),
        formatExactFloat(s.worstPeriod * 100),
        formatExactFloat(s.positivePeriods),
        formatExactFloat(s.maxDrawdown * 100),
        formatExactFloat(s.currentDrawdown * 100),
        s.drawdownStart || '',
        s.drawdownTrough || '',
        s.drawdownRecovery || 'Unrecovered',
        s.sharpe !== null ? formatExactFloat(s.sharpe) : null,
        s.sortino !== null ? formatExactFloat(s.sortino) : null,
        s.calmar !== null ? formatExactFloat(s.calmar) : null,
        formatExactFloat(s.var95 * 100),
        formatExactFloat(s.expectedShortfall95 * 100),
        formatExactFloat(s.skewness),
        formatExactFloat(s.excessKurtosis),
      ]),
    )
  }

  return rows.join('\r\n') + '\r\n'
}
