'use client'

import React, { useState, useEffect } from 'react'
import {
  Bookmark,
  Calendar,
  Clock,
  Download,
  FileSpreadsheet,
  Layers,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import { runInputSchema, type GlobalSettings, type Scenario } from '@/lib/projection'
import { MAX_JSON_IMPORT_BYTES, parseSafeJson } from '@/lib/security'
import { formatCurrency } from './interactive-fan-chart'

export interface SavedSetupRecord {
  id: string
  name: string
  savedAt: string
  scenarios: Scenario[]
  settings: GlobalSettings
}

interface SavedSimulationsViewProps {
  currentScenarios: Scenario[]
  currentSettings: GlobalSettings
  currency: string
  onLoadSetup: (scenarios: Scenario[], settings: GlobalSettings) => void
  onNavigate: (view: string) => void
}

const STORAGE_KEY = 'pathwise-saved-simulations-library'

const defaultTemplates: SavedSetupRecord[] = [
  {
    id: 'template-balanced',
    name: 'Institutional Global 60/40',
    savedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    scenarios: [
      {
        id: 'sc-60-40',
        name: 'Balanced Global 60/40',
        startingBalance: 50000,
        annualContribution: 5000,
        contributionGrowthPct: 0,
        accumulationYears: 20,
        withdrawalYears: 0,
        annualWithdrawalToday: 0,
        expectedReturnPct: 6.5,
        volatilityPct: 11,
        annualFeePct: 0.1,
        distribution: 'lognormal',
        degreesOfFreedom: 5,
      },
    ],
    settings: {
      simulations: 100000,
      seed: 20260301,
      inflationMeanPct: 2.5,
      inflationVolPct: 0,
      currency: 'USD',
      inflationAdjusted: true,
      targetToday: 250000,
    },
  },
  {
    id: 'template-retirement',
    name: 'Retirement Decumulation Stress Model',
    savedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    scenarios: [
      {
        id: 'sc-retire',
        name: 'Safe Withdrawal Strategy',
        startingBalance: 800000,
        annualContribution: 0,
        contributionGrowthPct: 0,
        accumulationYears: 0,
        withdrawalYears: 30,
        annualWithdrawalToday: 32000,
        expectedReturnPct: 5.5,
        volatilityPct: 12,
        annualFeePct: 0.15,
        distribution: 'student-t',
        degreesOfFreedom: 4,
      },
    ],
    settings: {
      simulations: 100000,
      seed: 20260301,
      inflationMeanPct: 2.8,
      inflationVolPct: 0.5,
      currency: 'USD',
      inflationAdjusted: true,
    },
  },
]

export function SavedSimulationsView({
  currentScenarios,
  currentSettings,
  currency,
  onLoadSetup,
  onNavigate,
}: SavedSimulationsViewProps) {
  const [savedList, setSavedList] = useState<SavedSetupRecord[]>(defaultTemplates)
  const [saveName, setSaveName] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored) {
        const parsed = parseSafeJson(stored, MAX_JSON_IMPORT_BYTES)
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSavedList(parsed as SavedSetupRecord[])
        }
      }
    } catch {}
  }, [])

  const persist = (items: SavedSetupRecord[]) => {
    setSavedList(items)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
    } catch {}
  }

  const handleSaveCurrent = () => {
    const name = saveName.trim() || `Simulation ${savedList.length + 1}`
    const record: SavedSetupRecord = {
      id: crypto.randomUUID(),
      name,
      savedAt: new Date().toISOString(),
      scenarios: currentScenarios,
      settings: currentSettings,
    }
    const updated = [record, ...savedList]
    persist(updated)
    setSaveName('')
  }

  const handleDelete = (id: string) => {
    const updated = savedList.filter(s => s.id !== id)
    persist(updated)
  }

  const handleLoad = (record: SavedSetupRecord) => {
    onLoadSetup(record.scenarios, record.settings)
    onNavigate('simulator')
  }

  const handleExportJson = (record: SavedSetupRecord) => {
    const blob = new Blob([JSON.stringify({ scenarios: record.scenarios, settings: record.settings }, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pathwise_setup_${record.name.toLowerCase().replace(/\s+/g, '_')}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null)
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > MAX_JSON_IMPORT_BYTES) {
      setImportError('JSON file exceeds the 1 MB security limit.')
      return
    }
    try {
      const text = await file.text()
      const sanitized = parseSafeJson(text, MAX_JSON_IMPORT_BYTES) as Record<string, unknown> | null
      const validated = runInputSchema.safeParse({
        scenarios: sanitized?.scenarios,
        settings: sanitized?.settings,
      })
      if (!validated.success) {
        setImportError('Invalid Pathwise JSON configuration structure or out-of-range parameters.')
        return
      }
      const record: SavedSetupRecord = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.json$/i, '').slice(0, 40) || 'Imported Setup',
        savedAt: new Date().toISOString(),
        scenarios: validated.data.scenarios,
        settings: validated.data.settings,
      }
      persist([record, ...savedList])
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse JSON setup file.')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
            <Bookmark className="w-5 h-5 text-sky-400" />
            <span>Saved Simulations &amp; Model Library</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Store and revisit customized scenario parameters, withdrawal plans, and stress models.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportJson}
            className="hidden"
            aria-label="Import Pathwise JSON setup file"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-secondary text-xs h-8 px-3 shrink-0"
            title="Import validated JSON configuration (max 1 MB)"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import JSON</span>
          </button>
          <input
            type="text"
            placeholder="Name this configuration…"
            value={saveName}
            onChange={e => setSaveName(e.target.value)}
            className="input-control text-xs w-56 h-8"
          />
          <button
            onClick={handleSaveCurrent}
            className="btn-primary text-xs h-8 px-3 shrink-0"
          >
            <span>Save Current Setup</span>
          </button>
        </div>
      </div>

      {importError && (
        <div role="alert" className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/30 text-xs text-rose-200">
          {importError}
        </div>
      )}

      {savedList.length === 0 ? (
        <div className="pathwise-card py-20 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-full bg-slate-900 border border-white/[0.08] flex items-center justify-center text-slate-500">
            <Bookmark className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-white">No Saved Setups Yet</h3>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Save your scenario assumptions from the simulator or click &quot;Save Current Setup&quot; above to preserve configurations locally.
            </p>
          </div>
          <button
            onClick={handleSaveCurrent}
            className="btn-secondary text-xs"
          >
            Save Default Configuration
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {savedList.map(record => {
            const sc = record.scenarios[0]
            const horizon = sc ? sc.accumulationYears + sc.withdrawalYears : 20
            const dateStr = new Date(record.savedAt).toLocaleDateString(undefined, {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            })

            return (
              <div key={record.id} className="pathwise-card p-5 space-y-4 hover:border-white/[0.15] transition-all">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-white truncate max-w-[200px]">
                    {record.name}
                  </h4>
                  <span className="text-[10px] text-slate-500 font-mono flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    <span>{dateStr}</span>
                  </span>
                </div>

                <div className="space-y-1 text-xs font-mono text-slate-300">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Scenarios:</span>
                    <span className="text-white font-sans">{record.scenarios.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Primary Principal:</span>
                    <span className="text-white tabular-nums">{formatCurrency(sc?.startingBalance ?? 0, currency, true)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Horizon:</span>
                    <span className="text-white">{horizon} Years</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Distribution:</span>
                    <span className="text-sky-400 uppercase font-sans text-[11px]">{sc?.distribution || 'Lognormal'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Return / Vol:</span>
                    <span className="text-emerald-400">{sc?.expectedReturnPct}%</span> / <span className="text-amber-300">{sc?.volatilityPct}%</span>
                  </div>
                </div>

                <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2">
                  <button
                    onClick={() => handleLoad(record)}
                    className="flex-1 btn-primary text-xs h-7"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Load in Simulator</span>
                  </button>

                  <button
                    onClick={() => handleExportJson(record)}
                    className="p-1.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-white/[0.08]"
                    title="Export JSON file"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => handleDelete(record.id)}
                    className="p-1.5 rounded bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 border border-white/[0.08]"
                    title="Delete saved setup"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
