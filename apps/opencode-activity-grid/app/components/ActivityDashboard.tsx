'use client'

import { css, styled } from '@yak/react'

import * as Hooks from '@effect/atom-react/Hooks'
import { RegistryProvider } from '@effect/atom-react/RegistryContext'

import { activityGridLayoutOverrideAtom } from '../atoms/activityGridLayoutOverrideAtom.ts'
import {
  type ActivityGridData,
  activityGridDayCount,
  activityGridHoursPerDayCount,
} from '../domain/activityGrid.ts'
import { ActivityGridLayoutOverrideSwitch } from './ActivityGridLayoutOverrideSwitch.tsx'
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
    <ActivityDashboardContent {...props} />
  </RegistryProvider>
)

const ActivityDashboardContent = (props: ActivityDashboardProps) => {
  const isActivityGridLayoutOverridden = Hooks.useAtomValue(
    activityGridLayoutOverrideAtom,
  )

  return (
    <ActivityDashboardViewport
      data-activity-grid-layout-overridden={
        isActivityGridLayoutOverridden ? 'true' : 'false'
      }
    >
      {props._tag === 'ActivityGridDataLoaded' ? (
        <>
          <ActivitySwitchesPositioner>
            <ActivityMetricSwitch />
            <ActivityGridLayoutOverrideSwitch />
          </ActivitySwitchesPositioner>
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
  )
}

const transposedVars = css`
  --activity-grid-is-transposed: 1;
  --activity-grid-template-columns: var(--activity-grid-hour-label-column-size) repeat(${activityGridDayCount}, var(--activity-grid-cell-size));
  --activity-grid-template-rows: var(--activity-grid-day-label-row-size) repeat(${activityGridHoursPerDayCount}, var(--activity-grid-cell-size));
  --activity-grid-day-label-flex-direction: column;
  --activity-grid-day-label-justify-content: center;
  --activity-grid-day-label-padding-right: 0;
  --activity-grid-day-label-sticky-top: 0;
  --activity-grid-day-label-sticky-left: auto;
  --activity-grid-hour-label-sticky-top: auto;
  --activity-grid-hour-label-sticky-left: 0;
  --activity-controls-left: 50%;
  --activity-controls-top: var(--activity-controls-offset);
  --activity-controls-bottom: auto;
  --activity-controls-transform: translateX(-50%);
  --activity-controls-flex-direction: row;
`

const nonTransposedVars = css`
  --activity-grid-is-transposed: 0;
  --activity-grid-template-columns: var(--activity-grid-day-label-column-size) repeat(${activityGridHoursPerDayCount}, var(--activity-grid-cell-size));
  --activity-grid-template-rows: var(--activity-grid-hour-label-row-size) repeat(${activityGridDayCount}, var(--activity-grid-cell-size));
  --activity-grid-day-label-flex-direction: row;
  --activity-grid-day-label-justify-content: flex-end;
  --activity-grid-day-label-padding-right: var(--activity-grid-day-label-padding-right-normal);
  --activity-grid-day-label-sticky-top: auto;
  --activity-grid-day-label-sticky-left: 0;
  --activity-grid-hour-label-sticky-top: 0;
  --activity-grid-hour-label-sticky-left: auto;
  --activity-controls-left: var(--activity-controls-offset);
  --activity-controls-top: 50%;
  --activity-controls-bottom: auto;
  --activity-controls-transform: translateY(-50%);
  --activity-controls-flex-direction: column;
`

// The tokens below describe the initial layout (days as rows, hours as
// columns). Horizontally stretched screens (aspect-ratio at least 1/1)
// transpose the grid (hours as rows, days as columns), unless the layout
// override switch flips that choice.
const ActivityDashboardViewport = styled.main`
  ${nonTransposedVars}

  @media (min-aspect-ratio: 1/1) {
    &[data-activity-grid-layout-overridden='false'] {
      ${transposedVars}
    }
  }

  @media (max-aspect-ratio: 1/1) {
    &[data-activity-grid-layout-overridden='true'] {
      ${transposedVars}
    }
  }

  @media (min-aspect-ratio: 1/1) {
    &[data-activity-grid-layout-overridden='true'] {
      ${nonTransposedVars}
    }
  }

  position: relative;
  min-height: 100dvh;
  width: 100%;
  overflow: hidden;
`

const ActivitySwitchesPositioner = styled.div`
  position: absolute;
  left: var(--activity-controls-left);
  top: var(--activity-controls-top);
  bottom: var(--activity-controls-bottom);
  transform: var(--activity-controls-transform);
  display: flex;
  flex-direction: var(--activity-controls-flex-direction);
  align-items: flex-start;
  gap: var(--activity-controls-gap);
  z-index: 5;
`

const CenteredActivityHeatmapGridArea = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: calc(
    var(--activity-viewport-padding) +
      var(--activity-grid-is-transposed, 0) *
      var(--activity-grid-extra-top-padding-when-transposed)
  );
  padding-right: var(--activity-viewport-padding);
  padding-left: calc(
    var(--activity-viewport-padding) +
      (1 - var(--activity-grid-is-transposed, 0)) *
      var(--activity-grid-extra-left-padding-when-not-transposed)
  );
  padding-bottom: var(--activity-viewport-padding);
`

const CenteredActivityLoadErrorPanel = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--activity-load-error-panel-gap);
  padding: var(--activity-viewport-padding);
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
