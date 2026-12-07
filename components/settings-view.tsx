'use client'

import React from 'react'
import {
  Check,
  Globe,
  Key,
  Moon,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sun,
} from 'lucide-react'
import type { GlobalSettings } from '@/lib/projection'

interface SettingsViewProps {
  theme: 'dark' | 'light'
  currency: string
  settings: GlobalSettings
  onToggleTheme: (theme: 'dark' | 'light') => void
  onUpdateCurrency: (currency: string) => void
  onUpdateSettings: (updates: Partial<GlobalSettings>) => void
  onResetAllDefaults: () => void
}

export function SettingsView({
  theme,
  currency,
  settings,
  onToggleTheme,
  onUpdateCurrency,
  onUpdateSettings,
  onResetAllDefaults,
}: SettingsViewProps) {
  const currencies = [
    { code: 'USD', symbol: '$', label: 'US Dollar (USD)' },
    { code: 'EUR', symbol: '€', label: 'Euro (EUR)' },
    { code: 'GBP', symbol: '£', label: 'British Pound (GBP)' },
    { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar (CAD)' },
    { code: 'AUD', symbol: 'A$', label: 'Australian Dollar (AUD)' },
    { code: 'JPY', symbol: '¥', label: 'Japanese Yen (JPY)' },
  ]

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-xl font-bold text-white font-sans flex items-center gap-2">
          <Sliders className="w-5 h-5 text-sky-400" />
          <span>Platform Settings &amp; Preferences</span>
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Configure appearance, base currency, default simulation scale, and market data credentials.
        </p>
      </div>

      <div className="pathwise-card p-6 space-y-6">
        {/* Theme Preference */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <h3 className="text-sm font-semibold text-white">Visual Interface Theme</h3>
            <p className="text-xs text-slate-400">
              Select between institutional deep charcoal dark mode and clean paper light mode.
            </p>
          </div>

          <div className="segmented-group">
            <button
              onClick={() => onToggleTheme('dark')}
              className={`segmented-btn flex items-center gap-1.5 ${theme === 'dark' ? 'active' : ''}`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>Dark Charcoal</span>
            </button>
            <button
              onClick={() => onToggleTheme('light')}
              className={`segmented-btn flex items-center gap-1.5 ${theme === 'light' ? 'active' : ''}`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Light Slate</span>
            </button>
          </div>
        </div>

        {/* Currency Preference */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <h3 className="text-sm font-semibold text-white">Base Presentation Currency</h3>
            <p className="text-xs text-slate-400">
              Sets formatting for financial figures, contribution targets, and export files.
            </p>
          </div>

          <select
            value={currency}
            onChange={e => onUpdateCurrency(e.target.value)}
            className="input-control text-xs w-56 font-mono"
          >
            {currencies.map(c => (
              <option key={c.code} value={c.code}>
                {c.symbol} · {c.label}
              </option>
            ))}
          </select>
        </div>

        {/* Default Simulation Scale */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <h3 className="text-sm font-semibold text-white">Default Simulation Iterations</h3>
            <p className="text-xs text-slate-400">
              Higher iteration counts increase percentile accuracy at the expense of compute time.
            </p>
          </div>

          <select
            value={settings.simulations}
            onChange={e => onUpdateSettings({ simulations: Number(e.target.value) as any })}
            className="input-control text-xs w-56 font-mono"
          >
            <option value="10000">10,000 paths (Rapid)</option>
            <option value="25000">25,000 paths (Standard)</option>
            <option value="50000">50,000 paths (High Precision)</option>
            <option value="100000">100,000 paths (Deep Research)</option>
          </select>
        </div>

        {/* Performance Mode */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <h3 className="text-sm font-semibold text-white">Performance &amp; Rendering Mode</h3>
            <p className="text-xs text-slate-400">
              Balances simulation throughput, WebGL quality, and memory footprint for lower-memory devices.
            </p>
          </div>

          <select
            value={settings.performanceMode ?? 'auto'}
            onChange={e => onUpdateSettings({ performanceMode: e.target.value as 'auto' | 'full' | 'lite' })}
            className="input-control text-xs w-56 font-mono"
          >
            <option value="auto">Auto (Device Adaptive)</option>
            <option value="full">Full Precision (Desktop / High RAM)</option>
            <option value="lite">Lite Mode (Low RAM / Battery Saver)</option>
          </select>
        </div>

        {/* Alpha Vantage API Key Status */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-sky-400" />
              <span>Alpha Vantage API Integration</span>
            </h3>
            <p className="text-xs text-slate-400">
              Used for optional real-time ticker lookup in the Asset Analysis module.
            </p>
          </div>

          <div className="text-right">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900 border border-white/[0.08] text-xs font-mono text-emerald-400">
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span>Server-Side Gateway Active</span>
            </span>
            <span className="text-[11px] text-slate-500 block mt-1">Configured in .env.local</span>
          </div>
        </div>

        {/* Reset to Factory Defaults */}
        <div className="flex items-center justify-between pt-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Reset Simulation Workspace</h3>
            <p className="text-xs text-slate-400">Restores all scenarios and global assumptions to factory defaults.</p>
          </div>

          <button
            onClick={onResetAllDefaults}
            className="btn-secondary text-xs h-8 px-3 text-rose-400 border-rose-500/30 hover:bg-rose-950/40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset All Defaults</span>
          </button>
        </div>
      </div>
    </div>
  )
}
