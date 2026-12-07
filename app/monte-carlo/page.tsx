import PathwiseApp from '@/components/pathwise-app'

export const metadata = {
  title: 'Portfolio Simulator | Pathwise',
  description: 'Explore hypothetical portfolio outcomes with transparent, user-controlled assumptions. Educational tool, not financial advice.',
}

export default function MonteCarloPage() {
  return <PathwiseApp initialView="simulator" />
}
