import PathwiseApp from '@/components/pathwise-app'

export const metadata = {
  title: 'Assumptions & Methodology | Pathwise',
  description: 'Learn how Pathwise projections and historical stock-analysis metrics are calculated and where they can mislead.',
}

export default function AssumptionsPage() {
  return <PathwiseApp initialView="methodology" />
}
