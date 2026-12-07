import PathwiseApp from '@/components/pathwise-app'

export const metadata = {
  title: 'Stock & ETF Analysis | Pathwise',
  description: 'Explore historical stock and fund returns, risk, drawdowns, and portfolio comparisons.',
}

export default function StocksPage() {
  return <PathwiseApp initialView="assets" />
}
