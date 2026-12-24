import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import './globals.css'

export const metadata: Metadata = {
  title: 'OpenCode activity — last 14 days',
  description:
    'Hourly heatmap of my OpenCode messages over the last 14 days in Europe/Moscow time',
}

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode
}) {
  return (
    <html lang="en" dir="ltr">
      <body>{children}</body>
    </html>
  )
}
