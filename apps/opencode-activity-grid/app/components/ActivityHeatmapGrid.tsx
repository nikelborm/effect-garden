'use client'

import { styled } from '@yak/react'

import * as Hooks from '@effect/atom-react/Hooks'

import { activityMetricAtom } from '../atoms/activityMetricAtom.ts'
import {
  type ActivityGridData,
  type ActivityMetric,
  activityGridHoursPerDayCount,
  activityIntensityLegendCellBackgroundColors,
  getHourlyActivityCellBackgroundColor,
  type HourlyActivityCell,
} from '../domain/activityGrid.ts'

const hourLabelsOfGrid: ReadonlyArray<string> = Array.from(
  { length: activityGridHoursPerDayCount },
  (_, hourOfDay) => String(hourOfDay).padStart(2, '0'),
)

const pluralizeWithCount = (
  count: number,
  singularLabel: string,
  pluralLabel: string,
): string => (count === 1 ? singularLabel : pluralLabel)

const numberFormatter = new Intl.NumberFormat('en-US')

export const ActivityHeatmapGrid = ({
  activityGridData,
}: {
  readonly activityGridData: ActivityGridData
}) => {
  const activityMetric = Hooks.useAtomValue(activityMetricAtom)

  return (
    <ActivityHeatmapGridFigure>
      <ActivityHeatmapGridScrollableArea>
        <ActivityHeatmapGridTable
          role="grid"
          aria-label="My OpenCode messages per hour over the last 14 days, Europe/Moscow time"
        >
          <ActivityHeatmapHourHeaderRow>
            <ActivityHeatmapDayLabelCell aria-hidden="true" />
            {hourLabelsOfGrid.map(hourLabel => (
              <ActivityHeatmapHourLabelCell key={hourLabel}>
                {hourLabel}
              </ActivityHeatmapHourLabelCell>
            ))}
          </ActivityHeatmapHourHeaderRow>
          {activityGridData.days.map(activityGridDay => (
            <ActivityHeatmapDayRow key={activityGridDay.dateIsoDay}>
              <ActivityHeatmapDayLabelCell
                title={`${activityGridDay.weekdayLabel} ${activityGridDay.dayLabel}, Europe/Moscow`}
              >
                {activityGridDay.weekdayLabel} {activityGridDay.dayLabel}
              </ActivityHeatmapDayLabelCell>
              {activityGridDay.cells.map(hourlyActivityCell => (
                <ActivityHeatmapHourCell
                  activityGridData={activityGridData}
                  activityMetric={activityMetric}
                  hourlyActivityCell={hourlyActivityCell}
                  key={`${hourlyActivityCell.dateIsoDay}-${hourlyActivityCell.hourOfDay}`}
                />
              ))}
            </ActivityHeatmapDayRow>
          ))}
        </ActivityHeatmapGridTable>
      </ActivityHeatmapGridScrollableArea>
      <ActivityHeatmapCaptionRow>
        <ActivityHeatmapSummaryText>
          {numberFormatter.format(activityGridData.totalMessageCount)}{' '}
          {pluralizeWithCount(
            activityGridData.totalMessageCount,
            'message',
            'messages',
          )}{' '}
          · {numberFormatter.format(activityGridData.totalTypedCharacterCount)}{' '}
          typed{' '}
          {pluralizeWithCount(
            activityGridData.totalTypedCharacterCount,
            'character',
            'characters',
          )}{' '}
          · last 14 days, Europe/Moscow · read live at{' '}
          {activityGridData.generatedAtLabel}
        </ActivityHeatmapSummaryText>
        <ActivityHeatmapLegend aria-label="Activity intensity legend">
          <span>Less</span>
          {activityIntensityLegendCellBackgroundColors.map(
            legendCellBackgroundColor => (
              <ActivityHeatmapLegendCell
                $backgroundColor={legendCellBackgroundColor}
                key={legendCellBackgroundColor}
              />
            ),
          )}
          <span>More</span>
        </ActivityHeatmapLegend>
      </ActivityHeatmapCaptionRow>
    </ActivityHeatmapGridFigure>
  )
}

const ActivityHeatmapHourCell = ({
  activityGridData,
  activityMetric,
  hourlyActivityCell,
}: {
  readonly activityGridData: ActivityGridData
  readonly activityMetric: ActivityMetric
  readonly hourlyActivityCell: HourlyActivityCell
}) => {
  const backgroundColorOfHourCell = getHourlyActivityCellBackgroundColor(
    hourlyActivityCell,
    activityMetric,
    activityGridData,
  )
  const hourLabelOfCell = String(hourlyActivityCell.hourOfDay).padStart(2, '0')

  return (
    <StyledActivityHeatmapHourCell
      role="gridcell"
      style={{ backgroundColor: backgroundColorOfHourCell }}
      title={`${hourlyActivityCell.dateIsoDay} ${hourLabelOfCell}:00 MSK — ${numberFormatter.format(hourlyActivityCell.messageCount)} ${pluralizeWithCount(hourlyActivityCell.messageCount, 'message', 'messages')}, ${numberFormatter.format(hourlyActivityCell.typedCharacterCount)} typed ${pluralizeWithCount(hourlyActivityCell.typedCharacterCount, 'character', 'characters')}`}
    />
  )
}

export const ActivityHeatmapGridFigure = styled.figure`
  margin: 0;
`

const ActivityHeatmapGridScrollableArea = styled.div`
  overflow-x: auto;
  padding-bottom: 4px;
`

const ActivityHeatmapGridTable = styled.div`
  display: grid;
  grid-template-columns: 72px repeat(24, 20px);
  column-gap: 4px;
  row-gap: 4px;
  width: max-content;
`

const ActivityHeatmapHourHeaderRow = styled.div`
  display: contents;
`

const ActivityHeatmapDayRow = styled.div`
  display: contents;
`

const ActivityHeatmapDayLabelCell = styled.div`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-right: 8px;
  font-size: 11px;
  line-height: 1;
  color: var(--foreground-muted);
  white-space: nowrap;
`

const ActivityHeatmapHourLabelCell = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  height: 16px;
  font-size: 10px;
  line-height: 1;
  color: var(--foreground-muted);
  font-variant-numeric: tabular-nums;
`

const StyledActivityHeatmapHourCell = styled.div`
  width: 20px;
  height: 20px;
  border-radius: 4px;
  background-color: var(--empty-cell-color);
`

const ActivityHeatmapCaptionRow = styled.figcaption`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin-top: 12px;
  flex-wrap: wrap;
`

const ActivityHeatmapSummaryText = styled.p`
  margin: 0;
  font-size: 12px;
  color: var(--foreground-muted);
`

const ActivityHeatmapLegend = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  font-size: 11px;
  color: var(--foreground-muted);
`

const ActivityHeatmapLegendCell = styled.span<{ $backgroundColor: string }>`
  width: 12px;
  height: 12px;
  border-radius: 3px;
  background-color: ${({ $backgroundColor }) => $backgroundColor};
`
