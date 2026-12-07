import { Zip, ZipDeflate, strToU8 } from 'fflate'
import type { RunResult, Scenario, ScenarioResult } from './projection'

export const BI_SCHEMA_VERSION = '2.0.0'
export const EXCEL_MAX_ROWS = 1_048_576
export const CHUNK_FLUSH_BYTES = 1_048_576 // ~1 MB streaming chunks

export interface BiExportOptions {
  includeBom?: boolean
  projectionStartDate?: string // YYYY-MM-DD
  outcomeMaxPathsPerScenario?: number | 'all' // default 'all'
  samplePathsPerScenario?: number // 1..250, default 25
  includeGrid?: boolean // default true
  includeOutcomes?: boolean // default true
  includeSamplePaths?: boolean // default true
  compressLevel?: 0 | 1 | 6 // 0 = fast store, 1 = fast deflate, 6 = standard
}

export interface ManifestFileEntry {
  filename: string
  rows: number
  bytes: number
  sha256: string
}

export interface ExportManifest {
  schema_version: string
  generated_at_iso: string
  include_bom: boolean
  projection_start_date: string
  simulations_per_scenario: number
  scenario_count: number
  seed: number
  currency: string
  inflation_adjusted_view: boolean
  files: ManifestFileEntry[]
}

export interface DataDictionaryEntry {
  file_name: string
  column_name: string
  data_type: 'string' | 'integer' | 'float64' | 'boolean' | 'date' | 'iso_datetime'
  unit_or_format: string
  nullable: boolean
  description: string
}

export interface ExportProgress {
  percent: number
  currentFile: string
  bytesWritten: number
}

/**
 * Neutralizes CSV spreadsheet formula injection (CWE-1236) and formats RFC 4180 cells cleanly.
 */
export function formatCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Cannot export non-finite number to CSV.')
    }
    const clean = value === 0 ? 0 : value
    return String(clean)
  }
  let text = String(value)
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`
  }
  return text
}

export function formatExactFloat(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error('Cannot export non-finite Float64 value.')
  }
  return String(value === 0 ? 0 : value)
}

export function formatCsvRow(cells: readonly (string | number | boolean | null | undefined)[]): string {
  return cells.map(formatCsvCell).join(',')
}

export function parseProjectionStartDate(dateStr?: string): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const t = Date.parse(`${dateStr}T00:00:00Z`)
    if (Number.isFinite(t)) return dateStr
  }
  return new Date().toISOString().slice(0, 10)
}

export function addYearsIsoDate(startDateIso: string, years: number): string {
  const [y, m, d] = startDateIso.split('-').map(Number)
  const dt = new Date(Date.UTC(y + years, (m || 1) - 1, d || 1))
  return dt.toISOString().slice(0, 10)
}

export const DATA_DICTIONARY: readonly DataDictionaryEntry[] = [
  // 1. pathwise_timeseries.csv
  { file_name: 'pathwise_timeseries.csv', column_name: 'scenario_id', data_type: 'string', unit_or_format: 'UUID / slug', nullable: false, description: 'Foreign key matching pathwise_scenarios.scenario_id.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'scenario_name', data_type: 'string', unit_or_format: 'UTF-8 text', nullable: false, description: 'Scenario display identifier.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'distribution_model', data_type: 'string', unit_or_format: 'enum', nullable: false, description: 'Return model: lognormal, student-t, or historical-bootstrap.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'year', data_type: 'integer', unit_or_format: '0..horizon', nullable: false, description: 'Simulation year index (0 = initial state).' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'calendar_year', data_type: 'integer', unit_or_format: 'YYYY', nullable: false, description: 'Calendar year derived from projection_start_date + year.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'projection_date', data_type: 'date', unit_or_format: 'YYYY-MM-DD', nullable: false, description: 'Annual observation date.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'portfolio_phase', data_type: 'string', unit_or_format: 'Accumulation | Withdrawal', nullable: false, description: 'Accumulation if year <= accumulation_years, else Withdrawal.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p5', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: '5th percentile nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p10', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: '10th percentile nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p25', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: '25th percentile nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p50', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Median (50th percentile) nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p75', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: '75th percentile nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p90', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: '90th percentile nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p95', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: '95th percentile nominal portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_mean', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Kahan arithmetic mean of nominal portfolio values.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_std_dev', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Sample standard deviation of nominal values.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_min', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Minimum nominal value across all simulated paths.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_max', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Maximum nominal value across all simulated paths.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p50_ci_low', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Lower 95% order-statistic CI bound for nominal median.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_p50_ci_high', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Upper 95% order-statistic CI bound for nominal median.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'nominal_mean_se', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Monte Carlo standard error of nominal mean.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p5', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: '5th percentile inflation-adjusted portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p10', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: '10th percentile inflation-adjusted portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p25', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: '25th percentile inflation-adjusted portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p50', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Median (50th percentile) real portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p75', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: '75th percentile real portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p90', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: '90th percentile real portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p95', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: '95th percentile real portfolio value.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_mean', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Kahan arithmetic mean of real portfolio values.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_std_dev', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Sample standard deviation of real values.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_min', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Minimum real value across all simulated paths.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_max', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Maximum real value across all simulated paths.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p50_ci_low', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Lower 95% order-statistic CI bound for real median.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_p50_ci_high', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Upper 95% order-statistic CI bound for real median.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'real_mean_se', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Monte Carlo standard error of real mean.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'cpi_median', data_type: 'float64', unit_or_format: 'index (base 1.0)', nullable: false, description: 'Median cumulative CPI price index at year t.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'cum_contrib_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Cumulative nominal capital contributed up to year t.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'cum_contrib_real_mean', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Mean cumulative inflation-adjusted contributions up to year t.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'cum_withdraw_nominal_mean', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Mean cumulative actual nominal withdrawals up to year t.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'cum_withdraw_real_mean', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Mean cumulative real withdrawals up to year t.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'depletion_risk_pct', data_type: 'float64', unit_or_format: 'percent (0..100)', nullable: false, description: 'Cumulative percentage of paths depleted on or before year t.' },
  { file_name: 'pathwise_timeseries.csv', column_name: 'target_today', data_type: 'float64', unit_or_format: 'currency (today)', nullable: true, description: 'Optional user target wealth in today dollars.' },

  // 2. pathwise_percentile_grid.csv
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'scenario_id', data_type: 'string', unit_or_format: 'UUID / slug', nullable: false, description: 'Foreign key matching pathwise_scenarios.scenario_id.' },
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'scenario_name', data_type: 'string', unit_or_format: 'UTF-8 text', nullable: false, description: 'Scenario display identifier.' },
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'year', data_type: 'integer', unit_or_format: '0..horizon', nullable: false, description: 'Simulation year index.' },
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'calendar_year', data_type: 'integer', unit_or_format: 'YYYY', nullable: false, description: 'Calendar year.' },
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'percentile', data_type: 'integer', unit_or_format: '0..100', nullable: false, description: 'Integer quantile level (0 = min, 50 = median, 100 = max).' },
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'nominal_value', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Nominal balance at this year and percentile.' },
  { file_name: 'pathwise_percentile_grid.csv', column_name: 'real_value', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Inflation-adjusted balance at this year and percentile.' },

  // 3. pathwise_path_outcomes.csv
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'scenario_id', data_type: 'string', unit_or_format: 'UUID / slug', nullable: false, description: 'Foreign key matching pathwise_scenarios.scenario_id.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'scenario_name', data_type: 'string', unit_or_format: 'UTF-8 text', nullable: false, description: 'Scenario display identifier.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'path_index', data_type: 'integer', unit_or_format: '0..simulations-1', nullable: false, description: 'Zero-based Common Random Number path index.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'horizon_years', data_type: 'integer', unit_or_format: 'years', nullable: false, description: 'Total horizon of the scenario.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'final_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Ending nominal portfolio balance at horizon.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'final_real', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Ending inflation-adjusted portfolio balance at horizon.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'annualized_twr', data_type: 'float64', unit_or_format: 'decimal ratio', nullable: false, description: 'Path annualized time-weighted return (0.07 = 7%).' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'max_drawdown_tw', data_type: 'float64', unit_or_format: 'decimal ratio (<= 0)', nullable: false, description: 'Maximum peak-to-trough time-weighted drawdown (-0.25 = -25%).' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'total_contrib_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Total nominal principal contributed over horizon.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'total_contrib_real', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Total real principal contributed over horizon along this CPI path.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'total_withdraw_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Total nominal withdrawals paid out along this path.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'total_withdraw_real', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Total real withdrawals paid out along this path.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'depleted_flag', data_type: 'integer', unit_or_format: '0 | 1', nullable: false, description: '1 if portfolio depleted during withdrawal phase, else 0.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'depletion_year', data_type: 'integer', unit_or_format: '0..horizon', nullable: false, description: 'First year of depletion (0 if never depleted).' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'below_real_invested_flag', data_type: 'integer', unit_or_format: '0 | 1', nullable: false, description: '1 if final_real < total_contrib_real, else 0.' },
  { file_name: 'pathwise_path_outcomes.csv', column_name: 'target_reached_flag', data_type: 'integer', unit_or_format: '0 | 1', nullable: true, description: '1 if target met under active mode, 0 if missed, empty if no target.' },

  // 4. pathwise_sample_paths.csv
  { file_name: 'pathwise_sample_paths.csv', column_name: 'scenario_id', data_type: 'string', unit_or_format: 'UUID / slug', nullable: false, description: 'Foreign key matching pathwise_scenarios.scenario_id.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'scenario_name', data_type: 'string', unit_or_format: 'UTF-8 text', nullable: false, description: 'Scenario display identifier.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'sample_slot', data_type: 'integer', unit_or_format: '0..M-1', nullable: false, description: 'Ordinal sample path slot.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'path_index', data_type: 'integer', unit_or_format: '0..simulations-1', nullable: false, description: 'Underlying simulation path index.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'year', data_type: 'integer', unit_or_format: '0..horizon', nullable: false, description: 'Simulation year index.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'calendar_year', data_type: 'integer', unit_or_format: 'YYYY', nullable: false, description: 'Calendar year.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'nominal_balance', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'End-of-year nominal balance on this sample path.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'real_balance', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'End-of-year real balance on this sample path.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'cpi_index', data_type: 'float64', unit_or_format: 'index (base 1.0)', nullable: false, description: 'Cumulative CPI price index on this sample path.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'annual_return', data_type: 'float64', unit_or_format: 'decimal ratio', nullable: false, description: 'Net annual investment return in year t.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'withdrawal_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Actual start-of-year nominal withdrawal in year t.' },
  { file_name: 'pathwise_sample_paths.csv', column_name: 'contribution_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'End-of-year nominal contribution in year t.' },

  // 5. pathwise_scenarios.csv
  { file_name: 'pathwise_scenarios.csv', column_name: 'scenario_id', data_type: 'string', unit_or_format: 'UUID / slug', nullable: false, description: 'Primary key for scenario dimension table.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'scenario_name', data_type: 'string', unit_or_format: 'UTF-8 text', nullable: false, description: 'Scenario display identifier.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'starting_balance', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Initial starting investment.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'annual_contribution', data_type: 'float64', unit_or_format: 'currency/yr', nullable: false, description: 'Base annual contribution during accumulation.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'contribution_growth_pct', data_type: 'float64', unit_or_format: 'percent', nullable: false, description: 'Annual growth rate applied to contributions.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'accumulation_years', data_type: 'integer', unit_or_format: 'years', nullable: false, description: 'Duration of contribution phase.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'withdrawal_years', data_type: 'integer', unit_or_format: 'years', nullable: false, description: 'Duration of decumulation phase.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'horizon_years', data_type: 'integer', unit_or_format: 'years', nullable: false, description: 'Total simulation horizon (accumulation + withdrawal).' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'annual_withdrawal_today', data_type: 'float64', unit_or_format: 'currency/yr (today)', nullable: false, description: 'Initial real spending target per withdrawal year.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'expected_return_pct', data_type: 'float64', unit_or_format: 'percent', nullable: false, description: 'Gross annual arithmetic expected return.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'volatility_pct', data_type: 'float64', unit_or_format: 'percent', nullable: false, description: 'Annual return standard deviation.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'annual_fee_pct', data_type: 'float64', unit_or_format: 'percent', nullable: false, description: 'Annual fee subtracted from expected return.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'distribution', data_type: 'string', unit_or_format: 'enum', nullable: false, description: 'Return distribution model.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'degrees_of_freedom', data_type: 'integer', unit_or_format: '3..10', nullable: false, description: 'Student-t degrees of freedom.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_nominal_p10', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Terminal year 10th percentile nominal value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_nominal_p50', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Terminal year median nominal value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_nominal_p90', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Terminal year 90th percentile nominal value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_nominal_mean', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Terminal year mean nominal value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_real_p10', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Terminal year 10th percentile real value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_real_p50', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Terminal year median real value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_real_p90', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Terminal year 90th percentile real value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'terminal_real_mean', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Terminal year mean real value.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'total_contrib_nominal', data_type: 'float64', unit_or_format: 'currency', nullable: false, description: 'Total nominal principal contributed.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'total_contrib_real_mean', data_type: 'float64', unit_or_format: 'currency (today)', nullable: false, description: 'Mean real principal contributed.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'prob_depletion', data_type: 'float64', unit_or_format: 'decimal ratio (0..1)', nullable: false, description: 'Probability of portfolio depletion during horizon.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'prob_below_real_invested', data_type: 'float64', unit_or_format: 'decimal ratio (0..1)', nullable: false, description: 'Probability of finishing below real total invested.' },
  { file_name: 'pathwise_scenarios.csv', column_name: 'prob_target_reached', data_type: 'float64', unit_or_format: 'decimal ratio (0..1)', nullable: true, description: 'Probability of reaching configured target_today.' },

  // 6. pathwise_run_metadata.csv
  { file_name: 'pathwise_run_metadata.csv', column_name: 'run_timestamp_iso', data_type: 'iso_datetime', unit_or_format: 'ISO-8601 UTC', nullable: false, description: 'Simulation execution timestamp.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'schema_version', data_type: 'string', unit_or_format: 'semver', nullable: false, description: 'BI export schema version.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'simulations', data_type: 'integer', unit_or_format: 'paths', nullable: false, description: 'Number of simulated paths per scenario.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'seed', data_type: 'integer', unit_or_format: 'uint32', nullable: false, description: 'Base PRNG seed.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'inflation_mean_pct', data_type: 'float64', unit_or_format: 'percent', nullable: false, description: 'Annual average inflation assumption.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'inflation_vol_pct', data_type: 'float64', unit_or_format: 'percent', nullable: false, description: 'Annual inflation standard deviation.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'target_today', data_type: 'float64', unit_or_format: 'currency (today)', nullable: true, description: 'Optional target amount in today dollars.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'currency', data_type: 'string', unit_or_format: 'ISO-4217', nullable: false, description: 'Display currency code.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'inflation_adjusted', data_type: 'boolean', unit_or_format: 'true | false', nullable: false, description: 'Whether inflation-adjusted mode was active.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'projection_start_date', data_type: 'date', unit_or_format: 'YYYY-MM-DD', nullable: false, description: 'Base calendar start date for projection years.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'scenario_count', data_type: 'integer', unit_or_format: '1..5', nullable: false, description: 'Number of scenarios in the run.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'duration_ms', data_type: 'float64', unit_or_format: 'milliseconds', nullable: false, description: 'Engine computation wall-clock duration.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'engine_precision', data_type: 'string', unit_or_format: 'text', nullable: false, description: 'Floating point precision specification.' },
  { file_name: 'pathwise_run_metadata.csv', column_name: 'prng_algorithm', data_type: 'string', unit_or_format: 'text', nullable: false, description: 'Pseudo-random generator and variance reduction.' },
]

/** Cross-environment SHA-256 hex digest using Web Crypto API (works in Browser, Web Worker, and Node 20+). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf =
    bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? (bytes.buffer as ArrayBuffer)
      : bytes.slice().buffer
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

class Sha256Incremental {
  private chunks: Uint8Array[] = []
  private totalBytes = 0

  push(u8: Uint8Array) {
    this.chunks.push(u8)
    this.totalBytes += u8.byteLength
  }

  get bytes() {
    return this.totalBytes
  }

  async finalizeHex(): Promise<string> {
    const merged = new Uint8Array(this.totalBytes)
    let offset = 0
    for (const c of this.chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    this.chunks = []
    return sha256Hex(merged)
  }
}

export function estimateExportRowCounts(runResult: RunResult, options: BiExportOptions = {}) {
  const totalYears = runResult.scenarios.reduce((acc, s) => acc + s.horizon + 1, 0)
  const gridRows = options.includeGrid === false ? 0 : totalYears * 101
  const maxPerScenario =
    options.outcomeMaxPathsPerScenario && options.outcomeMaxPathsPerScenario !== 'all'
      ? options.outcomeMaxPathsPerScenario
      : runResult.simulations
  const outcomeRows = options.includeOutcomes === false
    ? 0
    : runResult.scenarios.reduce((acc, s) => acc + Math.min(s.finalNominal.length, maxPerScenario), 0)
  const sampleLimit = Math.min(250, Math.max(1, options.samplePathsPerScenario ?? 25))
  const sampleRows = options.includeSamplePaths === false
    ? 0
    : runResult.scenarios.reduce((acc, s) => acc + Math.min(s.samplePaths.count, sampleLimit) * (s.horizon + 1), 0)

  const maxSingleTableRows = Math.max(totalYears, gridRows, outcomeRows, sampleRows)
  return {
    timeseriesRows: totalYears,
    gridRows,
    outcomeRows,
    sampleRows,
    scenariosRows: runResult.scenarios.length,
    metadataRows: 1,
    dictionaryRows: DATA_DICTIONARY.length,
    exceedsExcelLimit: maxSingleTableRows > EXCEL_MAX_ROWS,
    maxSingleTableRows,
  }
}

function getScenarioName(scenarios: Scenario[], scenarioId: string): string {
  return scenarios.find(s => s.id === scenarioId)?.name ?? scenarioId
}

/** Yields lines for each BI table cleanly in memory-bounded string batches (~512 KB–1 MB). */
export function buildTimeseriesRows(
  runResult: RunResult,
  scenarios: Scenario[],
  startDateIso: string,
): string[] {
  const startCalYear = Number(startDateIso.slice(0, 4))
  const headers = DATA_DICTIONARY.filter(d => d.file_name === 'pathwise_timeseries.csv').map(d => d.column_name)
  const lines: string[] = [headers.join(',')]
  const target = runResult.settings.targetToday ?? null

  for (const res of runResult.scenarios) {
    const scenario = scenarios.find(s => s.id === res.scenarioId)
    const name = scenario?.name ?? res.scenarioId
    const distribution = scenario?.distribution ?? 'lognormal'
    const accYears = scenario?.accumulationYears ?? res.horizon

    for (let yr = 0; yr <= res.horizon; yr++) {
      const calYear = startCalYear + yr
      const projDate = addYearsIsoDate(startDateIso, yr)
      const phase = yr <= accYears ? 'Accumulation' : 'Withdrawal'
      lines.push(
        formatCsvRow([
          res.scenarioId,
          name,
          distribution,
          yr,
          calYear,
          projDate,
          phase,
          res.nominal.p5[yr],
          res.nominal.p10[yr],
          res.nominal.p25[yr],
          res.nominal.p50[yr],
          res.nominal.p75[yr],
          res.nominal.p90[yr],
          res.nominal.p95[yr],
          res.nominal.mean[yr],
          res.nominalStats.stdDev[yr],
          res.nominalStats.min[yr],
          res.nominalStats.max[yr],
          res.nominalStats.p50CiLow[yr],
          res.nominalStats.p50CiHigh[yr],
          res.nominalStats.meanSe[yr],
          res.real.p5[yr],
          res.real.p10[yr],
          res.real.p25[yr],
          res.real.p50[yr],
          res.real.p75[yr],
          res.real.p90[yr],
          res.real.p95[yr],
          res.real.mean[yr],
          res.realStats.stdDev[yr],
          res.realStats.min[yr],
          res.realStats.max[yr],
          res.realStats.p50CiLow[yr],
          res.realStats.p50CiHigh[yr],
          res.realStats.meanSe[yr],
          res.cpiMedian[yr],
          res.cumContribNominalByYear[yr],
          res.cumContribRealMeanByYear[yr],
          res.cumWithdrawNominalMeanByYear[yr],
          res.cumWithdrawRealMeanByYear[yr],
          res.depletionRiskByYear[yr] * 100,
          target,
        ]),
      )
    }
  }

  return lines
}

export function buildScenariosCsvRows(runResult: RunResult, scenarios: Scenario[]): string[] {
  const headers = DATA_DICTIONARY.filter(d => d.file_name === 'pathwise_scenarios.csv').map(d => d.column_name)
  const lines: string[] = [headers.join(',')]

  for (const res of runResult.scenarios) {
    const sc = scenarios.find(s => s.id === res.scenarioId)
    const h = res.horizon
    lines.push(
      formatCsvRow([
        res.scenarioId,
        sc?.name ?? res.scenarioId,
        sc?.startingBalance ?? 0,
        sc?.annualContribution ?? 0,
        sc?.contributionGrowthPct ?? 0,
        sc?.accumulationYears ?? h,
        sc?.withdrawalYears ?? 0,
        h,
        sc?.annualWithdrawalToday ?? 0,
        sc?.expectedReturnPct ?? 0,
        sc?.volatilityPct ?? 0,
        sc?.annualFeePct ?? 0,
        sc?.distribution ?? 'lognormal',
        sc?.degreesOfFreedom ?? 5,
        res.nominal.p10[h],
        res.nominal.p50[h],
        res.nominal.p90[h],
        res.nominal.mean[h],
        res.real.p10[h],
        res.real.p50[h],
        res.real.p90[h],
        res.real.mean[h],
        res.totalContributedNominal,
        res.totalContributedReal,
        res.probDepletion,
        res.probBelowRealInvested,
        res.probTargetReached,
      ]),
    )
  }

  return lines
}

export function buildRunMetadataCsvRows(runResult: RunResult, startDateIso: string): string[] {
  const headers = DATA_DICTIONARY.filter(d => d.file_name === 'pathwise_run_metadata.csv').map(d => d.column_name)
  const s = runResult.settings
  return [
    headers.join(','),
    formatCsvRow([
      runResult.runTimestampIso,
      BI_SCHEMA_VERSION,
      runResult.simulations,
      s.seed,
      s.inflationMeanPct,
      s.inflationVolPct,
      s.targetToday ?? null,
      s.currency,
      s.inflationAdjusted,
      startDateIso,
      runResult.scenarios.length,
      runResult.durationMs,
      'IEEE-754 Float64 + Neumaier Kahan',
      'xoshiro128** (CRN)',
    ]),
  ]
}

export function buildDataDictionaryCsvRows(): string[] {
  const headers = ['file_name', 'column_name', 'data_type', 'unit_or_format', 'nullable', 'description']
  const lines = [headers.join(',')]
  for (const d of DATA_DICTIONARY) {
    lines.push(formatCsvRow([d.file_name, d.column_name, d.data_type, d.unit_or_format, d.nullable, d.description]))
  }
  return lines
}

export function buildSamplePathsRows(
  runResult: RunResult,
  scenarios: Scenario[],
  startDateIso: string,
  sampleLimit = 25,
): string[] {
  const startCalYear = Number(startDateIso.slice(0, 4))
  const headers = DATA_DICTIONARY.filter(d => d.file_name === 'pathwise_sample_paths.csv').map(d => d.column_name)
  const lines: string[] = [headers.join(',')]

  for (const res of runResult.scenarios) {
    const name = getScenarioName(scenarios, res.scenarioId)
    const sp = res.samplePaths
    const count = Math.min(sp.count, Math.max(1, sampleLimit))
    const h = sp.horizon
    for (let sIdx = 0; sIdx < count; sIdx++) {
      const pIdx = sp.pathIndices[sIdx]
      const base = sIdx * (h + 1)
      for (let yr = 0; yr <= h; yr++) {
        const off = base + yr
        lines.push(
          formatCsvRow([
            res.scenarioId,
            name,
            sIdx,
            pIdx,
            yr,
            startCalYear + yr,
            sp.nominal[off],
            sp.real[off],
            sp.cpi[off],
            sp.annualReturn[off],
            sp.withdrawalNominal[off],
            sp.contributionNominal[off],
          ]),
        )
      }
    }
  }

  return lines
}

async function streamLinesToZipEntry(
  zip: Zip,
  filename: string,
  includeBom: boolean,
  lineProducer: (emitChunk: (lines: string[]) => Promise<void>) => Promise<number>,
  compressLevel: 0 | 1 | 6,
  cancelled: () => boolean,
): Promise<ManifestFileEntry> {
  const entry = new ZipDeflate(filename, { level: compressLevel })
  zip.add(entry)
  const hasher = new Sha256Incremental()

  if (includeBom && filename.endsWith('.csv')) {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf])
    hasher.push(bom)
    entry.push(bom, false)
  }

  const emitChunk = async (lines: string[]) => {
    if (cancelled()) throw new DOMException('Export cancelled', 'AbortError')
    if (lines.length === 0) return
    const payload = strToU8(`${lines.join('\r\n')}\r\n`)
    hasher.push(payload)
    entry.push(payload, false)
  }

  const rowCount = await lineProducer(emitChunk)
  if (cancelled()) throw new DOMException('Export cancelled', 'AbortError')

  entry.push(new Uint8Array(0), true)
  const sha256 = await hasher.finalizeHex()
  return {
    filename,
    rows: rowCount,
    bytes: hasher.bytes,
    sha256,
  }
}

/**
 * Generates a complete streaming ZIP bundle containing all 6 Power BI/Tableau CSVs,
 * data_dictionary.csv, and manifest.json (with SHA-256 digests), flushing in ~1 MB chunks.
 */
export async function generateBiExportZip(
  runResult: RunResult,
  scenarios: Scenario[],
  options: BiExportOptions = {},
  callbacks: { cancelled?: () => boolean; progress?: (p: ExportProgress) => void } = {},
): Promise<{ zipBytes: Uint8Array; manifest: ExportManifest }> {
  const includeBom = options.includeBom ?? false
  const startDateIso = parseProjectionStartDate(options.projectionStartDate ?? runResult.settings.projectionStartDate)
  const startCalYear = Number(startDateIso.slice(0, 4))
  const compressLevel = options.compressLevel ?? 1
  const cancelled = callbacks.cancelled ?? (() => false)
  const progress = callbacks.progress ?? (() => undefined)

  const outputChunks: Uint8Array[] = []
  let bytesWritten = 0

  const zip = new Zip((err, data, _final) => {
    if (err) throw err
    if (data && data.byteLength > 0) {
      outputChunks.push(data)
      bytesWritten += data.byteLength
    }
  })

  const manifestEntries: ManifestFileEntry[] = []

  const report = (pct: number, currentFile: string) => progress({ percent: pct, currentFile, bytesWritten })

  // 1. pathwise_timeseries.csv
  report(5, 'pathwise_timeseries.csv')
  manifestEntries.push(
    await streamLinesToZipEntry(
      zip,
      'pathwise_timeseries.csv',
      includeBom,
      async emit => {
        const lines = buildTimeseriesRows(runResult, scenarios, startDateIso)
        await emit(lines)
        return lines.length - 1
      },
      compressLevel,
      cancelled,
    ),
  )

  // 2. pathwise_percentile_grid.csv (streamed in chunks ~8,000 rows to bound memory)
  if (options.includeGrid !== false) {
    report(20, 'pathwise_percentile_grid.csv')
    manifestEntries.push(
      await streamLinesToZipEntry(
        zip,
        'pathwise_percentile_grid.csv',
        includeBom,
        async emit => {
          const headers = DATA_DICTIONARY.filter(d => d.file_name === 'pathwise_percentile_grid.csv').map(d => d.column_name)
          await emit([headers.join(',')])
          let totalRows = 0
          let batch: string[] = []
          for (const res of runResult.scenarios) {
            const name = getScenarioName(scenarios, res.scenarioId)
            for (let yr = 0; yr <= res.horizon; yr++) {
              const calYear = startCalYear + yr
              const gridBase = yr * 101
              for (let p = 0; p <= 100; p++) {
                batch.push(
                  formatCsvRow([
                    res.scenarioId,
                    name,
                    yr,
                    calYear,
                    p,
                    res.nominalGrid[gridBase + p],
                    res.realGrid[gridBase + p],
                  ]),
                )
                totalRows++
              }
              if (batch.length >= 8000) {
                await emit(batch)
                batch = []
              }
            }
          }
          if (batch.length > 0) await emit(batch)
          return totalRows
        },
        compressLevel,
        cancelled,
      ),
    )
  }

  // 3. pathwise_path_outcomes.csv (streamed in 5,000-row batches for 100k+ path exports)
  if (options.includeOutcomes !== false) {
    report(45, 'pathwise_path_outcomes.csv')
    manifestEntries.push(
      await streamLinesToZipEntry(
        zip,
        'pathwise_path_outcomes.csv',
        includeBom,
        async emit => {
          const headers = DATA_DICTIONARY.filter(d => d.file_name === 'pathwise_path_outcomes.csv').map(d => d.column_name)
          await emit([headers.join(',')])
          const hasTarget = runResult.settings.targetToday !== undefined && runResult.settings.targetToday > 0
          const targetVal = runResult.settings.targetToday ?? 0
          const useRealTarget = runResult.settings.inflationAdjusted
          const maxPaths =
            options.outcomeMaxPathsPerScenario && options.outcomeMaxPathsPerScenario !== 'all'
              ? options.outcomeMaxPathsPerScenario
              : runResult.simulations

          let totalRows = 0
          let batch: string[] = []
          for (const res of runResult.scenarios) {
            const name = getScenarioName(scenarios, res.scenarioId)
            const totalN = res.finalNominal.length
            const take = Math.min(totalN, maxPaths)
            const stride = take < totalN ? totalN / take : 1
            for (let k = 0; k < take; k++) {
              const i = Math.min(totalN - 1, Math.floor(k * stride))
              const depYear = res.depletionYears[i]
              const finNom = res.finalNominal[i]
              const finReal = res.finalReal[i]
              const contribReal = res.pathContribReal[i]
              const targetReached = hasTarget
                ? ((useRealTarget ? finReal : finNom) >= targetVal ? 1 : 0)
                : null
              batch.push(
                formatCsvRow([
                  res.scenarioId,
                  name,
                  i,
                  res.horizon,
                  finNom,
                  finReal,
                  res.annualizedTWR[i],
                  res.maxDrawdownTW[i],
                  res.totalContributedNominal,
                  contribReal,
                  res.pathWithdrawNominal[i],
                  res.pathWithdrawReal[i],
                  depYear > 0 ? 1 : 0,
                  depYear,
                  finReal < contribReal ? 1 : 0,
                  targetReached,
                ]),
              )
              totalRows++
              if (batch.length >= 5000) {
                await emit(batch)
                batch = []
              }
            }
          }
          if (batch.length > 0) await emit(batch)
          return totalRows
        },
        compressLevel,
        cancelled,
      ),
    )
  }

  // 4. pathwise_sample_paths.csv
  if (options.includeSamplePaths !== false) {
    report(75, 'pathwise_sample_paths.csv')
    manifestEntries.push(
      await streamLinesToZipEntry(
        zip,
        'pathwise_sample_paths.csv',
        includeBom,
        async emit => {
          const lines = buildSamplePathsRows(runResult, scenarios, startDateIso, options.samplePathsPerScenario ?? 25)
          await emit(lines)
          return lines.length - 1
        },
        compressLevel,
        cancelled,
      ),
    )
  }

  // 5. pathwise_scenarios.csv
  report(85, 'pathwise_scenarios.csv')
  manifestEntries.push(
    await streamLinesToZipEntry(
      zip,
      'pathwise_scenarios.csv',
      includeBom,
      async emit => {
        const lines = buildScenariosCsvRows(runResult, scenarios)
        await emit(lines)
        return lines.length - 1
      },
      compressLevel,
      cancelled,
    ),
  )

  // 6. pathwise_run_metadata.csv
  report(90, 'pathwise_run_metadata.csv')
  manifestEntries.push(
    await streamLinesToZipEntry(
      zip,
      'pathwise_run_metadata.csv',
      includeBom,
      async emit => {
        const lines = buildRunMetadataCsvRows(runResult, startDateIso)
        await emit(lines)
        return lines.length - 1
      },
      compressLevel,
      cancelled,
    ),
  )

  // 7. data_dictionary.csv
  report(94, 'data_dictionary.csv')
  manifestEntries.push(
    await streamLinesToZipEntry(
      zip,
      'data_dictionary.csv',
      includeBom,
      async emit => {
        const lines = buildDataDictionaryCsvRows()
        await emit(lines)
        return lines.length - 1
      },
      compressLevel,
      cancelled,
    ),
  )

  // 8. manifest.json
  report(98, 'manifest.json')
  const manifest: ExportManifest = {
    schema_version: BI_SCHEMA_VERSION,
    generated_at_iso: new Date().toISOString(),
    include_bom: includeBom,
    projection_start_date: startDateIso,
    simulations_per_scenario: runResult.simulations,
    scenario_count: runResult.scenarios.length,
    seed: runResult.settings.seed,
    currency: runResult.settings.currency,
    inflation_adjusted_view: runResult.settings.inflationAdjusted,
    files: manifestEntries,
  }
  const manifestU8 = strToU8(`${JSON.stringify(manifest, null, 2)}\n`)
  const manifestEntry = new ZipDeflate('manifest.json', { level: compressLevel })
  zip.add(manifestEntry)
  manifestEntry.push(manifestU8, true)
  zip.end()

  const zipBytes = new Uint8Array(bytesWritten)
  let offset = 0
  for (const chunk of outputChunks) {
    zipBytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  report(100, 'complete')
  return { zipBytes, manifest }
}
