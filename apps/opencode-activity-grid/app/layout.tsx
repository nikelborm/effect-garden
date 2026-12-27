import type { Metadata } from 'next'
import type { CSSProperties, ReactNode } from 'react'

import {
  activityGridDayCount,
  emptyActivityCellColor,
} from './domain/activityGrid.ts'
import './globals.css'

export const metadata: Metadata = {
  title: `OpenCode activity — last ${activityGridDayCount} days`,
  description: `Hourly heatmap of my OpenCode messages over the last ${activityGridDayCount} days in Europe/Moscow time`,
}

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode
}) {
  return (
    <html
      lang="en"
      dir="ltr"
      data-google-analytics-opt-out=""
      style={{ '--empty-cell-color': emptyActivityCellColor } as CSSProperties}
    >
      <body>{children}</body>
    </html>
  )
}
