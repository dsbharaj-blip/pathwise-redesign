import PathwiseApp from '@/components/pathwise-app'

export const metadata = {
  title: 'Diagnostics | Pathwise',
  description: 'Run statistical, deterministic, cancellation, and stock-analysis validation checks.',
}

export default function DiagnosticsPage() {
  return <PathwiseApp initialView="diagnostics" />
}
