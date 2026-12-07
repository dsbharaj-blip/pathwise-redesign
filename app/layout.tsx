import type { Metadata, Viewport } from 'next'
import './globals.css'

const Analytics = () => null

export const metadata: Metadata = {
  title: 'Pathwise — Portfolio Projection Lab',
  description: 'Explore hypothetical portfolio outcomes with transparent, user-controlled assumptions. Educational tool, not financial advice.',
  openGraph: {
    title: 'Pathwise — Portfolio Projection Lab',
    description: 'Explore hypothetical portfolio outcomes with transparent, user-controlled assumptions. Educational tool, not financial advice.',
  },
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: 'white' },
    { media: '(prefers-color-scheme: dark)', color: 'black' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="dark bg-background">
      <body className="antialiased">
        {children}
        <Analytics />
      </body>
    </html>
  )
}
