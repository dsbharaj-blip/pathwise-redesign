# Pathwise BI Export Schema (`v2.0.0`)

Pathwise exports a normalized star-schema ZIP archive designed for direct ingestion into **Microsoft Power BI**, **Tableau Desktop / Cloud**, **DuckDB / PostgreSQL**, and **Python / pandas**.

## Archive Contents

| File | Grain | Purpose |
| --- | --- | --- |
| `pathwise_scenarios.csv` | 1 row per scenario | Dimension table (`scenario_id` PK) with input assumptions and headline terminal outcomes |
| `pathwise_timeseries.csv` | 1 row per `(scenario_id, year)` | Yearly quantile bands (`p5..p95`), Kahan mean, std dev, min/max, 95% median CI, mean MC SE, CPI, cashflows, depletion risk % |
| `pathwise_percentile_grid.csv` | 1 row per `(scenario_id, year, percentile)` | Full 101-point distribution (`percentile = 0..100`) per scenario year for smooth quantile curves & BI slicers |
| `pathwise_path_outcomes.csv` | 1 row per `(scenario_id, path_index)` | Terminal nominal/real wealth, annualized TWR, max TW drawdown, total real contributions, withdrawals, depletion flag/year |
| `pathwise_sample_paths.csv` | 1 row per `(scenario_id, sample_slot, year)` | Full annual time series for deterministic sampled paths (configurable `1..250` per scenario) |
| `pathwise_run_metadata.csv` | 1 row per run | Global run configuration, timestamp, seed, schema version, precision, and PRNG metadata |
| `data_dictionary.csv` | 1 row per exported column | Self-describing catalog of column names, data types, units/formats, nullability, and definitions |
| `manifest.json` | JSON object | Per-file row counts, byte sizes, and lowercase hex **SHA-256** checksums computed over exact CSV bytes |

## Format & Precision Guarantees

- **Naming & Delimiter**: Lowercase `snake_case` headers, RFC 4180 comma-separated values with `\r\n` line endings.
- **Exact IEEE-754 Float64**: Every floating-point value (`final_nominal`, `real_p50`, `annualized_twr`, etc.) is formatted via ECMAScript shortest round-trip serialization (`String(x)`) so `Number(csvCell) === originalFloat64` bit-for-bit without cent-rounding drift or `Float32` truncation. Negative zero (`-0`) is normalized to `0`, and `NaN` / `±Infinity` fail fast at the exporter boundary.
- **Encoding**: UTF-8 without BOM by default (`includeBom: false`); optional UTF-8 BOM (`0xEF 0xBB 0xBF`) can be enabled in the UI for legacy Excel versions and is included in the SHA-256 byte digest recorded in `manifest.json`.
- **Spreadsheet Formula Neutralization (CWE-1236)**: Any string cell beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` is prefixed with `'` prior to RFC 4180 CSV quoting.
- **Excel 1,048,576-Row Warning**: If `pathwise_path_outcomes.csv` or `pathwise_percentile_grid.csv` exceeds Excel's single-sheet row limit (`1,048,576`), the UI displays an explicit warning and allows strided path downsampling (`10k` / `25k` / `50k` per scenario) or direct ingestion via Power BI / Tableau / Power Query.

## Star Schema Joins (Power BI & Tableau)

Link every fact table to `pathwise_scenarios.csv` via `scenario_id` (`Many-to-One`, single filter direction from `pathwise_scenarios` → fact tables).

### Sample Power BI DAX Measures
```dax
Median Terminal Real Wealth =
CALCULATE(
    MAX(pathwise_timeseries[real_p50]),
    FILTER(
        pathwise_timeseries,
        pathwise_timeseries[year] = MAX(pathwise_scenarios[horizon_years])
    )
)

Scenario Depletion Rate =
AVERAGE(pathwise_path_outcomes[depleted_flag])
```
