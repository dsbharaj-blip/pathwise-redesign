'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import dynamic from 'next/dynamic'
import {
  Activity,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileSpreadsheet,
  HelpCircle,
  Layers,
  Menu,
  Moon,
  Play,
  ShieldCheck,
  Sliders,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react'
import {
  globalSettingsSchema,
  runInputSchema,
  type GlobalSettings,
  type RunResult,
  type Scenario,
} from '@/lib/projection'
import { startSimulationWorkerTask, type SimulationTaskHandle } from '@/lib/sim-client'
import { parseSafeJson } from '@/lib/security'

const ViewLoadingFallback = () => (
  <div className="pathwise-card p-10 text-center space-y-2">
    <div className="text-xs font-mono text-sky-400 animate-pulse">Loading workspace…</div>
  </div>
)

const OverviewView = dynamic(() => import('./overview-view').then(m => m.OverviewView), {
  loading: ViewLoadingFallback,
})
const SimulatorView = dynamic(() => import('./simulator-view').then(m => m.SimulatorView), {
  loading: ViewLoadingFallback,
})
const ScenarioView = dynamic(() => import('./scenario-view').then(m => m.ScenarioView), {
  loading: ViewLoadingFallback,
})
const AssetAnalysisView = dynamic(() => import('./asset-analysis-view').then(m => m.AssetAnalysisView), {
  loading: ViewLoadingFallback,
})
const SavedSimulationsView = dynamic(() => import('./saved-simulations-view').then(m => m.SavedSimulationsView), {
  loading: ViewLoadingFallback,
})
const ReportsExportView = dynamic(() => import('./reports-export-view').then(m => m.ReportsExportView), {
  loading: ViewLoadingFallback,
})
const DiagnosticsView = dynamic(() => import('./diagnostics-view').then(m => m.DiagnosticsView), {
  loading: ViewLoadingFallback,
})
const MethodologyView = dynamic(() => import('./methodology-view').then(m => m.MethodologyView), {
  loading: ViewLoadingFallback,
})
const SettingsView = dynamic(() => import('./settings-view').then(m => m.SettingsView), {
  loading: ViewLoadingFallback,
})

interface PathwiseAppProps {
  initialView?: string
}

const defaultInitialScenarios: Scenario[] = [
  {
    id: 'scenario-1',
    name: 'Global Equity Growth',
    startingBalance: 25000,
    annualContribution: 6000,
    contributionGrowthPct: 0,
    accumulationYears: 20,
    withdrawalYears: 0,
    annualWithdrawalToday: 0,
    expectedReturnPct: 7.5,
    volatilityPct: 16,
    annualFeePct: 0,
    distribution: 'lognormal',
    degreesOfFreedom: 5,
  },
  {
    id: 'scenario-2',
    name: 'Balanced Wealth 60/40',
    startingBalance: 50000,
    annualContribution: 4000,
    contributionGrowthPct: 0,
    accumulationYears: 20,
    withdrawalYears: 0,
    annualWithdrawalToday: 0,
    expectedReturnPct: 6.0,
    volatilityPct: 10,
    annualFeePct: 0,
    distribution: 'lognormal',
    degreesOfFreedom: 5,
  },
  {
    id: 'scenario-3',
    name: 'All-Equity Aggressive',
    startingBalance: 10000,
    annualContribution: 10000,
    contributionGrowthPct: 0,
    accumulationYears: 25,
    withdrawalYears: 0,
    annualWithdrawalToday: 0,
    expectedReturnPct: 9.5,
    volatilityPct: 18,
    annualFeePct: 0,
    distribution: 'student-t',
    degreesOfFreedom: 4,
  },
]

const defaultScenario = (): Scenario => ({
  id: crypto.randomUUID(),
  name: 'New Scenario',
  startingBalance: 25000,
  annualContribution: 6000,
  contributionGrowthPct: 0,
  accumulationYears: 20,
  withdrawalYears: 0,
  annualWithdrawalToday: 0,
  expectedReturnPct: 7.5,
  volatilityPct: 16,
  annualFeePct: 0,
  distribution: 'lognormal',
  degreesOfFreedom: 5,
})

const defaultSettings: GlobalSettings = {
  simulations: 25000,
  seed: 20260301,
  inflationMeanPct: 2.5,
  inflationVolPct: 0,
  currency: 'USD',
  inflationAdjusted: false,
  performanceMode: 'auto',
}

export default function PathwiseApp({ initialView = 'overview' }: PathwiseAppProps) {
  const [currentView, setCurrentView] = useState(initialView)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [currency, setCurrency] = useState('USD')

  // Core Simulation State
  const [scenarios, setScenarios] = useState<Scenario[]>(defaultInitialScenarios)
  const [settings, setSettings] = useState<GlobalSettings>(defaultSettings)
  const [results, setResults] = useState<RunResult | null>(null)
  const [activeScenarioId, setActiveScenarioId] = useState(defaultInitialScenarios[0].id)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ percent: number; scenario: number; total: number } | null>(null)
  const [outdated, setOutdated] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const simTaskRef = useRef<SimulationTaskHandle | null>(null)
  const runIdRef = useRef(0)

  // Initialize theme on mount
  useEffect(() => {
    const isDark = theme === 'dark'
    if (isDark) {
      document.documentElement.classList.add('dark')
      document.documentElement.classList.remove('light')
    } else {
      document.documentElement.classList.add('light')
      document.documentElement.classList.remove('dark')
    }
  }, [theme])

  // Close mobile drawer on Escape key
  useEffect(() => {
    if (!mobileNavOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileNavOpen])

  // Sync navigation with browser URL history
  const handleNavigate = useCallback((view: string) => {
    setCurrentView(view)
    setMobileNavOpen(false)
    const routeMap: Record<string, string> = {
      overview: '/',
      simulator: '/monte-carlo',
      scenarios: '/monte-carlo',
      assets: '/stocks',
      saved: '/monte-carlo',
      reports: '/monte-carlo',
      diagnostics: '/diagnostics',
      methodology: '/assumptions',
      settings: '/monte-carlo',
    }
    const targetPath = routeMap[view]
    if (targetPath && typeof window !== 'undefined' && window.location.pathname !== targetPath) {
      window.history.pushState({ view }, '', targetPath)
    }
  }, [])

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname
      if (path === '/monte-carlo') setCurrentView('simulator')
      else if (path === '/stocks') setCurrentView('assets')
      else if (path === '/assumptions') setCurrentView('methodology')
      else if (path === '/diagnostics') setCurrentView('diagnostics')
      else setCurrentView('overview')
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // Show toast notification
  const showToast = (message: string) => {
    setToast(message)
    setTimeout(() => setToast(null), 3500)
  }

  // Cancel running simulation
  const cancelSimulation = useCallback(() => {
    runIdRef.current += 1
    simTaskRef.current?.cancel()
    simTaskRef.current = null
    setRunning(false)
    setProgress(null)
    showToast('Simulation aborted. Retaining previous results.')
  }, [])

  // Execute Simulation inside Web Worker (non-blocking UI)
  const runSimulation = useCallback(
    async (customScenarios?: unknown, customSettings?: GlobalSettings) => {
      const targetScenarios = Array.isArray(customScenarios) ? (customScenarios as Scenario[]) : scenarios
      const rawSettings = customSettings && 'simulations' in customSettings ? customSettings : settings

      // Apply Lite Mode / Low-RAM safety budget if explicitly set or auto-detected on constrained device
      const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined
      const isLowResource = Boolean(
        (nav?.deviceMemory !== undefined && nav.deviceMemory <= 4) ||
          (nav?.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 2),
      )
      const effectiveMode = rawSettings.performanceMode ?? 'auto'
      const useLiteCap = effectiveMode === 'lite' || (effectiveMode === 'auto' && isLowResource)
      const adjustedSettings: GlobalSettings =
        useLiteCap && rawSettings.simulations > 25000
          ? { ...rawSettings, simulations: 25000 }
          : rawSettings

      if (useLiteCap && rawSettings.simulations > 25000) {
        showToast('Performance mode capped run at 25,000 paths to protect device memory.')
      }

      const parsedSettings = globalSettingsSchema.safeParse(adjustedSettings)
      const parsedInput = runInputSchema.safeParse({ scenarios: targetScenarios, settings: adjustedSettings })
      if (!parsedSettings.success || !parsedInput.success) {
        showToast('Please check scenario inputs.')
        return
      }

      simTaskRef.current?.cancel()
      const runId = ++runIdRef.current
      setRunning(true)
      setProgress({ percent: 0, scenario: 1, total: targetScenarios.length })

      const handle = startSimulationWorkerTask(parsedInput.data, runId, val => {
        if (runId === runIdRef.current) {
          setProgress({
            percent: Math.min(
              100,
              Math.floor(((val.scenarioIndex + val.completedPaths / val.totalPaths) / targetScenarios.length) * 100),
            ),
            scenario: val.scenarioIndex + 1,
            total: targetScenarios.length,
          })
        }
      })
      simTaskRef.current = handle

      try {
        const res = await handle.promise
        if (runId === runIdRef.current) {
          setResults(res)
          setRunning(false)
          setProgress(null)
          setOutdated(false)
          showToast(`Simulation complete (${adjustedSettings.simulations.toLocaleString()} paths).`)
        }
      } catch (err) {
        if (runId === runIdRef.current) {
          setRunning(false)
          setProgress(null)
          if (!(err instanceof DOMException && err.name === 'AbortError')) {
            showToast('Simulation interrupted.')
          }
        }
      } finally {
        if (simTaskRef.current === handle) {
          simTaskRef.current = null
        }
      }
    },
    [scenarios, settings],
  )

  // Automatically execute an initial baseline run on mount inside Web Worker
  useEffect(() => {
    let unmounted = false
    let activeTask: SimulationTaskHandle | null = null

    const initialRun = async () => {
      let initialScenarios = defaultInitialScenarios
      let initialSettings: GlobalSettings = { ...defaultSettings, simulations: 25000 }

      if (typeof window !== 'undefined' && window.location.search) {
        const params = new URLSearchParams(window.location.search)
        const encoded = params.get('s')
        if (encoded && encoded.length <= 24_000) {
          try {
            const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
            const binStr = atob(base64)
            const bytes = Uint8Array.from(binStr, c => c.charCodeAt(0))
            const decodedStr = new TextDecoder().decode(bytes)
            const parsedJson = parseSafeJson(decodedStr, 24_000) as Record<string, unknown> | null
            const validated = runInputSchema.safeParse({
              scenarios: parsedJson?.scenarios,
              settings: parsedJson?.settings,
            })
            if (validated.success) {
              initialScenarios = validated.data.scenarios
              initialSettings = validated.data.settings
              setScenarios(initialScenarios)
              setSettings(initialSettings)
              setActiveScenarioId(initialScenarios[0].id)
            }
          } catch {}
        }
      }

      try {
        const task = startSimulationWorkerTask(
          { scenarios: initialScenarios, settings: { ...initialSettings, simulations: Math.min(initialSettings.simulations, 25000) as GlobalSettings['simulations'] } },
          1,
        )
        activeTask = task
        const res = await task.promise
        if (!unmounted) {
          setResults(res)
        }
      } catch {}
    }

    void initialRun()
    return () => {
      unmounted = true
      activeTask?.cancel()
    }
  }, [])

  // Scenario updates
  const handleUpdateScenario = (id: string, updates: Partial<Scenario>) => {
    setScenarios(cur => cur.map(s => (s.id === id ? ({ ...s, ...updates } as Scenario) : s)))
    setOutdated(true)
  }

  const handleAddScenario = (duplicate = false) => {
    if (scenarios.length >= 5) return
    const active = scenarios.find(s => s.id === activeScenarioId) ?? scenarios[0]
    const base = duplicate ? active : defaultScenario()
    const copy: Scenario = {
      ...base,
      id: crypto.randomUUID(),
      name: duplicate ? `${base.name} Copy`.slice(0, 30) : `Scenario ${scenarios.length + 1}`,
    }
    setScenarios(cur => [...cur, copy])
    setActiveScenarioId(copy.id)
    setOutdated(true)
  }

  const handleRemoveScenario = (id: string) => {
    if (scenarios.length <= 1) return
    const next = scenarios.filter(s => s.id !== id)
    setScenarios(next)
    setActiveScenarioId(next[0].id)
    setOutdated(true)
  }

  // Load Presets
  const handleLoadPreset = (presetName: string) => {
    if (presetName === 'balanced') {
      const s: Scenario = {
        ...defaultScenario(),
        id: crypto.randomUUID(),
        name: 'Balanced Global 60/40',
        startingBalance: 25000,
        annualContribution: 6000,
        accumulationYears: 20,
        withdrawalYears: 0,
        expectedReturnPct: 7.5,
        volatilityPct: 12,
      }
      setScenarios([s])
      setActiveScenarioId(s.id)
      void runSimulation([s])
    } else if (presetName === 'aggressive') {
      const s: Scenario = {
        ...defaultScenario(),
        id: crypto.randomUUID(),
        name: 'All-Equity Growth',
        startingBalance: 10000,
        annualContribution: 10000,
        accumulationYears: 30,
        withdrawalYears: 0,
        expectedReturnPct: 9.5,
        volatilityPct: 18,
        distribution: 'student-t',
        degreesOfFreedom: 4,
      }
      setScenarios([s])
      setActiveScenarioId(s.id)
      void runSimulation([s])
    } else if (presetName === 'retirement') {
      const s: Scenario = {
        ...defaultScenario(),
        id: crypto.randomUUID(),
        name: 'Retirement Decumulation',
        startingBalance: 750000,
        annualContribution: 0,
        accumulationYears: 0,
        withdrawalYears: 25,
        annualWithdrawalToday: 36000,
        expectedReturnPct: 6.0,
        volatilityPct: 10,
      }
      setScenarios([s])
      setActiveScenarioId(s.id)
      void runSimulation([s])
    }
  }

  // Asset Bridge
  const handleSendToProjection = (
    name: string,
    returns: number[],
    factor: number,
    volatility: number,
    excessKurtosis: number,
  ) => {
    const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0
    const expected = mean * factor * 100
    const distribution = excessKurtosis > 1 ? 'student-t' : 'lognormal'

    const importedScenario: Scenario = {
      ...defaultScenario(),
      id: crypto.randomUUID(),
      name: name.slice(0, 30),
      expectedReturnPct: parseFloat(expected.toFixed(2)),
      volatilityPct: parseFloat((volatility * 100).toFixed(2)),
      distribution,
      historicalReturns: returns,
      annualizationFactor: factor,
    }

    setScenarios(cur => {
      if (cur.length >= 5) {
        return [importedScenario, ...cur.slice(0, 4)]
      }
      return [...cur, importedScenario]
    })
    setActiveScenarioId(importedScenario.id)
    setOutdated(true)
    handleNavigate('simulator')
    showToast(`Transferred ${name} to Simulator.`)
  }

  // Nav items configuration
  const navItems = [
    { id: 'overview', label: 'Overview', icon: Compass },
    { id: 'simulator', label: 'Portfolio Simulator', icon: Play },
    { id: 'scenarios', label: 'Scenario Analysis', icon: Layers },
    { id: 'assets', label: 'Asset & ETF Analysis', icon: TrendingUp },
    { id: 'saved', label: 'Saved Simulations', icon: Bookmark },
    { id: 'reports', label: 'Reports & Exports', icon: FileSpreadsheet },
    { id: 'diagnostics', label: 'Diagnostics', icon: ShieldCheck },
    { id: 'methodology', label: 'Methodology', icon: BookOpen },
    { id: 'settings', label: 'Settings', icon: Sliders },
  ]

  const viewTitles: Record<string, string> = {
    overview: 'Overview Dashboard',
    simulator: 'Portfolio Simulator & Results',
    scenarios: 'Scenario Comparison & Stress Testing',
    assets: 'Asset & ETF Quantitative Analysis',
    saved: 'Saved Simulation Library',
    reports: 'Reports, PowerBI & Tableau Center',
    diagnostics: 'Monte Carlo Engine Diagnostics',
    methodology: 'Assumptions & Mathematical Methodology',
    settings: 'Platform Settings & Preferences',
  }

  return (
    <div className={`app-container ${theme}`}>
      {/* PERSISTENT LEFT SIDEBAR (Desktop & Tablet) */}
      <aside className={`app-sidebar ${sidebarCollapsed ? 'collapsed' : ''}`} aria-label="Workspace navigation">
        <div className="app-sidebar-header">
          <a
            href="/"
            onClick={e => {
              e.preventDefault()
              handleNavigate('overview')
            }}
            className="app-brand"
          >
            <div className="brand-icon-box">
              <Activity className="w-5 h-5 text-white" />
            </div>
            {!sidebarCollapsed && (
              <div className="flex flex-col">
                <span className="leading-tight tracking-tight">Pathwise</span>
                <span className="text-[9px] font-mono text-sky-400 font-bold uppercase tracking-wider">
                  Quantitative Lab
                </span>
              </div>
            )}
          </a>

          {!sidebarCollapsed && (
            <button
              onClick={() => setSidebarCollapsed(true)}
              className="text-slate-400 hover:text-slate-200 p-1"
              title="Collapse sidebar"
              aria-label="Collapse navigation sidebar"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex-1 py-4 overflow-y-auto">
          {!sidebarCollapsed && <div className="nav-section-label">Workspaces</div>}

          {navItems.map(item => {
            const Icon = item.icon
            const isActive = currentView === item.id
            return (
              <button
                key={item.id}
                onClick={() => handleNavigate(item.id)}
                className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
                title={item.label}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-sky-400' : 'text-slate-400'}`} />
                {!sidebarCollapsed && <span className="sidebar-text truncate">{item.label}</span>}
              </button>
            )
          })}
        </div>

        <div className="p-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400 font-mono">
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span className="text-[11px] text-slate-300">Engine Ready</span>
            </div>
          ) : (
            <button
              onClick={() => setSidebarCollapsed(false)}
              className="w-full flex justify-center text-slate-400 hover:text-white py-1"
              title="Expand sidebar"
              aria-label="Expand navigation sidebar"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}

          {!sidebarCollapsed && <span className="text-[10px] text-slate-400">v2.4 Pro</span>}
        </div>
      </aside>

      {/* MOBILE SLIDE-OVER NAVIGATION DRAWER (<768px) */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile workspace navigation"
        >
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
          />
          <nav className="relative z-10 w-72 max-w-[82vw] h-full bg-slate-950 border-r border-white/10 flex flex-col p-4 overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <div className="brand-icon-box">
                  <Activity className="w-5 h-5 text-white" />
                </div>
                <div>
                  <div className="font-bold text-white text-sm">Pathwise</div>
                  <div className="text-[10px] font-mono text-sky-400 uppercase">Quantitative Lab</div>
                </div>
              </div>
              <button
                onClick={() => setMobileNavOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-300 hover:bg-slate-900"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="py-3 space-y-1">
              {navItems.map(item => {
                const Icon = item.icon
                const isActive = currentView === item.id
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full min-h-[44px] flex items-center gap-3 px-3 rounded-lg text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                        : 'text-slate-300 hover:bg-slate-900'
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-sky-400' : 'text-slate-400'}`} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
          </nav>
        </div>
      )}

      {/* MAIN VIEWPORT */}
      <div className="app-main">
        {/* PERSISTENT TOP NAVIGATION */}
        <header className="app-topbar">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg bg-slate-900 border border-white/[0.08] text-slate-200"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {sidebarCollapsed && (
              <button
                onClick={() => setSidebarCollapsed(false)}
                className="hidden md:inline-flex text-slate-400 hover:text-white mr-1"
                title="Expand sidebar"
                aria-label="Expand sidebar"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            <div className="flex items-center gap-2 text-xs font-mono text-slate-400 truncate">
              <span className="text-slate-400 hidden sm:inline">Pathwise</span>
              <span className="hidden sm:inline">/</span>
              <span className="text-white font-semibold font-sans truncate">
                {viewTitles[currentView] || 'Workspace'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Currency Selector */}
            <select
              value={currency}
              onChange={e => setCurrency(e.target.value)}
              aria-label="Currency selector"
              className="bg-slate-900 border border-white/[0.08] text-white text-xs font-mono rounded-lg px-2 py-1.5 min-h-[36px] focus:outline-none"
            >
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
              <option value="CAD">CAD (C$)</option>
              <option value="AUD">AUD (A$)</option>
              <option value="JPY">JPY (¥)</option>
            </select>

            {/* Theme Toggle */}
            <button
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="min-w-[36px] min-h-[36px] p-2 rounded-lg bg-slate-900 border border-white/[0.08] text-slate-300 hover:text-white transition-colors"
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
              aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-sky-400" />}
            </button>

            {/* Methodology quick link */}
            <button
              onClick={() => handleNavigate('methodology')}
              className="hidden sm:flex items-center gap-1.5 text-xs text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-slate-900"
            >
              <HelpCircle className="w-3.5 h-3.5 text-sky-400" />
              <span>Formulas</span>
            </button>

            {/* Primary Action Button */}
            <button
              onClick={() => {
                if (currentView !== 'simulator') {
                  handleNavigate('simulator')
                } else {
                  void runSimulation()
                }
              }}
              disabled={running}
              className="btn-primary text-xs h-8 px-3 font-semibold"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span className="hidden xs:inline sm:inline">
                {running ? 'Simulating…' : currentView === 'simulator' ? 'Run Simulation' : 'Launch Simulator'}
              </span>
            </button>
          </div>
        </header>

        {/* VIEW CONTENTS */}
        <main className="app-content">
          {currentView === 'overview' && (
            <OverviewView
              scenarios={scenarios}
              settings={settings}
              results={results}
              running={running}
              currency={currency}
              onNavigate={handleNavigate}
              onRunSimulation={runSimulation}
              onLoadPreset={handleLoadPreset}
            />
          )}

          {currentView === 'simulator' && (
            <SimulatorView
              scenarios={scenarios}
              settings={settings}
              results={results}
              running={running}
              progress={progress}
              currency={currency}
              activeScenarioId={activeScenarioId}
              outdated={outdated}
              onSelectScenario={setActiveScenarioId}
              onUpdateScenario={handleUpdateScenario}
              onAddScenario={handleAddScenario}
              onRemoveScenario={handleRemoveScenario}
              onUpdateSettings={updates => {
                setSettings(cur => ({ ...cur, ...updates }))
                setOutdated(true)
              }}
              onRunSimulation={runSimulation}
              onCancelSimulation={cancelSimulation}
              onSaveSetup={() => {
                try {
                  localStorage.setItem('pathwise-simulator-setup', JSON.stringify({ scenarios, settings }))
                  showToast('Configuration saved in browser.')
                } catch {
                  showToast('Storage error.')
                }
              }}
              onShareSetup={() => {
                const encoded = btoa(
                  Array.from(new TextEncoder().encode(JSON.stringify({ scenarios, settings })), b =>
                    String.fromCharCode(b),
                  ).join(''),
                )
                  .replace(/\+/g, '-')
                  .replace(/\//g, '_')
                  .replace(/=+$/g, '')
                const url = `${window.location.origin}/monte-carlo?s=${encoded}`
                navigator.clipboard.writeText(url)
                showToast('Share link copied to clipboard.')
              }}
              onExportJson={() => {
                const blob = new Blob([JSON.stringify({ scenarios, settings }, null, 2)], {
                  type: 'application/json',
                })
                const url = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = url
                a.download = 'pathwise_setup.json'
                a.click()
                URL.revokeObjectURL(url)
              }}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === 'scenarios' && (
            <ScenarioView
              scenarios={scenarios}
              settings={settings}
              results={results}
              running={running}
              currency={currency}
              onSelectScenario={setActiveScenarioId}
              onAddScenario={handleAddScenario}
              onRunSimulation={runSimulation}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === 'assets' && (
            <AssetAnalysisView
              currency={currency}
              onSendToProjection={handleSendToProjection}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === 'saved' && (
            <SavedSimulationsView
              currentScenarios={scenarios}
              currentSettings={settings}
              currency={currency}
              onLoadSetup={(sc, set) => {
                setScenarios(sc)
                setSettings(set)
                setActiveScenarioId(sc[0].id)
                setOutdated(true)
                showToast('Setup loaded into simulator.')
              }}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === 'reports' && (
            <ReportsExportView
              scenarios={scenarios}
              settings={settings}
              results={results}
              currency={currency}
              onNavigate={handleNavigate}
            />
          )}

          {currentView === 'diagnostics' && <DiagnosticsView />}

          {currentView === 'methodology' && <MethodologyView />}

          {currentView === 'settings' && (
            <SettingsView
              theme={theme}
              currency={currency}
              settings={settings}
              onToggleTheme={setTheme}
              onUpdateCurrency={setCurrency}
              onUpdateSettings={updates => setSettings(cur => ({ ...cur, ...updates }))}
              onResetAllDefaults={() => {
                setScenarios(defaultInitialScenarios)
                setSettings(defaultSettings)
                setActiveScenarioId(defaultInitialScenarios[0].id)
                setOutdated(true)
                showToast('All parameters reset to factory defaults.')
              }}
            />
          )}
        </main>
      </div>

      {/* Floating Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 border border-sky-500/40 text-sky-200 text-xs font-mono shadow-2xl flex items-center gap-2"
        >
          <Activity className="w-3.5 h-3.5 text-sky-400" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  )
}
