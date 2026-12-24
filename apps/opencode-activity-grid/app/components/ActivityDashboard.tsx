'use client'

import { styled } from '@yak/react'

import { RegistryProvider } from '@effect/atom-react/RegistryContext'

import type { ActivityGridData } from '../domain/activityGrid.ts'
import { ActivityHeatmapGrid } from './ActivityHeatmapGrid.tsx'
import { ActivityMetricSwitch } from './ActivityMetricSwitch.tsx'

export type ActivityDashboardProps =
  | {
      readonly _tag: 'ActivityGridDataLoaded'
      readonly activityGridData: ActivityGridData
    }
  | {
      readonly _tag: 'ActivityGridDataLoadFailed'
      readonly loadFailureMessage: string
    }

export const ActivityDashboard = (props: ActivityDashboardProps) => (
  <RegistryProvider>
    <ActivityDashboardViewport>
      {props._tag === 'ActivityGridDataLoaded' ? (
        <>
          <ActivityMetricSwitch />
          <CenteredActivityHeatmapGridArea>
            <ActivityHeatmapGrid activityGridData={props.activityGridData} />
          </CenteredActivityHeatmapGridArea>
        </>
      ) : (
        <CenteredActivityLoadErrorPanel>
          <ActivityLoadErrorTitle>
            Could not read your OpenCode activity
          </ActivityLoadErrorTitle>
          <ActivityLoadErrorMessage>
            {props.loadFailureMessage}
          </ActivityLoadErrorMessage>
        </CenteredActivityLoadErrorPanel>
      )}
    </ActivityDashboardViewport>
  </RegistryProvider>
)

const ActivityDashboardViewport = styled.main`
  position: relative;
  min-height: 100dvh;
  width: 100%;
  overflow: hidden;
`

const CenteredActivityHeatmapGridArea = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
`

const CenteredActivityLoadErrorPanel = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  text-align: center;
`

const ActivityLoadErrorTitle = styled.h1`
  margin: 0;
  font-size: 18px;
  font-weight: 650;
`

const ActivityLoadErrorMessage = styled.p`
  margin: 0;
  max-width: 560px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--foreground-muted);
`
