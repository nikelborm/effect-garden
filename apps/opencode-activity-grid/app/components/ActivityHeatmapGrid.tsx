'use client'

import { styled } from '@yak/react'
import type { CSSProperties } from 'react'

import * as Hooks from '@effect/atom-react/Hooks'

import { activityMetricAtom } from '../atoms/activityMetricAtom.ts'
import {
  type ActivityGridData,
  type ActivityGridDay,
  type ActivityMetric,
  activityGridDayCount,
  activityGridHoursPerDayCount,
  activityIntensityLegendCellBackgroundColors,
  emptyActivityCellColor,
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

const fullWeekdayDateLabelFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})

// Noon UTC keeps the calendar day (and its weekday) intact in any time zone.
const getFullWeekdayDateLabel = (dateIsoDay: string): string =>
  fullWeekdayDateLabelFormatter.format(new Date(`${dateIsoDay}T12:00:00Z`))

const getHourSliceLabel = (hourOfDay: number): string =>
  `${String(hourOfDay).padStart(2, '0')}:00-${String((hourOfDay + 1) % activityGridHoursPerDayCount).padStart(2, '0')}:00`

const formatActivityCounts = ({
  messageCount,
  typedCharacterCount,
}: Pick<HourlyActivityCell, 'messageCount' | 'typedCharacterCount'>): string =>
  `${numberFormatter.format(messageCount)} ${pluralizeWithCount(messageCount, 'message', 'messages')}\n${numberFormatter.format(typedCharacterCount)} typed ${pluralizeWithCount(typedCharacterCount, 'character', 'characters')}`

const getActivityTotalsOfDay = (
  activityGridDay: ActivityGridDay,
): Pick<HourlyActivityCell, 'messageCount' | 'typedCharacterCount'> =>
  activityGridDay.cells.reduce(
    (totals, hourlyActivityCell) => ({
      messageCount: totals.messageCount + hourlyActivityCell.messageCount,
      typedCharacterCount:
        totals.typedCharacterCount + hourlyActivityCell.typedCharacterCount,
    }),
    { messageCount: 0, typedCharacterCount: 0 },
  )

const getActivityTotalsOfHourOfDay = (
  activityGridData: ActivityGridData,
  hourOfDay: number,
): Pick<HourlyActivityCell, 'messageCount' | 'typedCharacterCount'> => {
  let messageCount = 0
  let typedCharacterCount = 0

  for (const activityGridDay of activityGridData.days) {
    const hourlyActivityCellOfDay = activityGridDay.cells.find(
      hourlyActivityCell => hourlyActivityCell.hourOfDay === hourOfDay,
    )

    if (hourlyActivityCellOfDay !== undefined) {
      messageCount += hourlyActivityCellOfDay.messageCount
      typedCharacterCount += hourlyActivityCellOfDay.typedCharacterCount
    }
  }

  return { messageCount, typedCharacterCount }
}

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
          aria-label={`My OpenCode messages per hour over the last ${activityGridDayCount} days, Europe/Moscow time`}
        >
          <ActivityHeatmapHourHeaderRow>
            <ActivityHeatmapCornerCell aria-hidden="true" />
            {hourLabelsOfGrid.map((hourLabel, hourIndex) => (
              <ActivityHeatmapHourLabelCell
                key={hourLabel}
                style={{ '--hour-index': hourIndex } as CSSProperties}
                title={`${getHourSliceLabel(hourIndex)}\n${formatActivityCounts(getActivityTotalsOfHourOfDay(activityGridData, hourIndex))}`}
              >
                {hourLabel}
              </ActivityHeatmapHourLabelCell>
            ))}
          </ActivityHeatmapHourHeaderRow>
          {activityGridData.days.map((activityGridDay, dayIndex) => (
            <ActivityHeatmapDayRow key={activityGridDay.dateIsoDay}>
              <ActivityHeatmapDayLabelCell
                style={{ '--day-index': dayIndex } as CSSProperties}
                title={`${getFullWeekdayDateLabel(activityGridDay.dateIsoDay)}\n${formatActivityCounts(getActivityTotalsOfDay(activityGridDay))}`}
              >
                <span>{activityGridDay.weekdayLabel}</span>
                <span>{activityGridDay.dayOfMonthLabel}</span>
                <span>{activityGridDay.monthLabel}</span>
              </ActivityHeatmapDayLabelCell>
              {activityGridDay.cells.map(hourlyActivityCell => (
                <ActivityHeatmapHourCell
                  activityGridData={activityGridData}
                  activityMetric={activityMetric}
                  dayIndex={dayIndex}
                  hourlyActivityCell={hourlyActivityCell}
                  isMonday={activityGridDay.weekdayLabel === 'Mo'}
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
          · last {activityGridDayCount} days, Europe/Moscow · read live at{' '}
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
  dayIndex,
  hourlyActivityCell,
  isMonday,
}: {
  readonly activityGridData: ActivityGridData
  readonly activityMetric: ActivityMetric
  readonly dayIndex: number
  readonly hourlyActivityCell: HourlyActivityCell
  readonly isMonday: boolean
}) => {
  const backgroundColorOfHourCell = getHourlyActivityCellBackgroundColor(
    hourlyActivityCell,
    activityMetric,
    activityGridData,
  )
  const isFirstHourCellOfDay = hourlyActivityCell.hourOfDay === 0
  const isLastHourCellOfDay =
    hourlyActivityCell.hourOfDay === activityGridHoursPerDayCount - 1
  const hourCellHasActivityShade =
    backgroundColorOfHourCell !== emptyActivityCellColor

  return (
    <StyledActivityHeatmapHourCell
      role="gridcell"
      style={
        {
          '--active-hour-cell-color': backgroundColorOfHourCell,
          '--cell-background-color': isMonday
            ? emptyActivityCellColor
            : backgroundColorOfHourCell,
          '--day-index': dayIndex,
          '--hour-index': hourlyActivityCell.hourOfDay,
          '--is-first-hour-cell-of-day': isFirstHourCellOfDay ? 1 : 0,
          '--is-last-hour-cell-of-day': isLastHourCellOfDay ? 1 : 0,
          '--is-monday-cell': isMonday ? 1 : 0,
        } as CSSProperties
      }
      title={`${getFullWeekdayDateLabel(hourlyActivityCell.dateIsoDay)}, ${getHourSliceLabel(hourlyActivityCell.hourOfDay)}\n${formatActivityCounts(hourlyActivityCell)}`}
    >
      {isMonday && !isLastHourCellOfDay ? (
        <ActivityHeatmapMondayCellConnector aria-hidden="true" />
      ) : null}
      {isMonday && hourCellHasActivityShade ? (
        <ActivityHeatmapMondayActiveHourSquare aria-hidden="true" />
      ) : null}
    </StyledActivityHeatmapHourCell>
  )
}

export const ActivityHeatmapGridFigure = styled.figure`
  display: flex;
  flex-direction: column;
  max-width: 100%;
  max-height: 100%;
  margin: 0;
`

const ActivityHeatmapGridScrollableArea = styled.div`
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding-right: 4px;
  padding-bottom: 4px;
`

const ActivityHeatmapGridTable = styled.div`
  --activity-grid-cell-gap: 4px;
  display: grid;
  grid-template-columns: var(--activity-grid-template-columns);
  grid-template-rows: var(--activity-grid-template-rows);
  column-gap: var(--activity-grid-cell-gap);
  row-gap: var(--activity-grid-cell-gap);
  width: max-content;
`

const ActivityHeatmapHourHeaderRow = styled.div`
  display: contents;
`

const ActivityHeatmapDayRow = styled.div`
  display: contents;
`

// Labels stick to an edge of the scrollable area: day labels to the left
// when days are rows and to the top when days are columns (and vice versa
// for hour labels), switched by the sticky vars in ActivityDashboard. The
// background and gap-sized box-shadows to the right and below (plus the
// diagonal corner where they cross) keep cells scrolling underneath from
// showing through a stuck label, beside it, or between labels — the Monday
// connectors fill the grid gaps, so without this they would peek through
// the gaps between labels inside the stuck band.
const ActivityHeatmapCornerCell = styled.div`
  grid-column: 1;
  grid-row: 1;
  position: sticky;
  top: 0;
  left: 0;
  z-index: 4;
  background-color: var(--background);
  box-shadow:
    var(--activity-grid-cell-gap, 4px) 0 0 var(--background),
    0 var(--activity-grid-cell-gap, 4px) 0 var(--background),
    var(--activity-grid-cell-gap, 4px)
      var(--activity-grid-cell-gap, 4px) 0 var(--background);
`

const ActivityHeatmapDayLabelCell = styled.div`
  grid-column: calc(
    var(--activity-grid-is-transposed) * (var(--day-index, 0) + 2) +
      (1 - var(--activity-grid-is-transposed)) * 1
  );
  grid-row: calc(
    var(--activity-grid-is-transposed) * 1 +
      (1 - var(--activity-grid-is-transposed)) * (var(--day-index, 0) + 2)
  );
  position: sticky;
  top: var(--activity-grid-day-label-sticky-top);
  left: var(--activity-grid-day-label-sticky-left);
  z-index: calc(var(--activity-grid-is-transposed, 0) + 2);
  background-color: var(--background);
  box-shadow:
    var(--activity-grid-cell-gap, 4px) 0 0 var(--background),
    0 var(--activity-grid-cell-gap, 4px) 0 var(--background),
    var(--activity-grid-cell-gap, 4px)
      var(--activity-grid-cell-gap, 4px) 0 var(--background);
  display: flex;
  flex-direction: var(--activity-grid-day-label-flex-direction);
  align-items: center;
  justify-content: var(--activity-grid-day-label-justify-content);
  gap: 4px;
  padding-right: var(--activity-grid-day-label-padding-right);
  font-size: 11px;
  line-height: 1;
  color: var(--foreground-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
`

const ActivityHeatmapHourLabelCell = styled.div`
  grid-column: calc(
    var(--activity-grid-is-transposed) * 1 +
      (1 - var(--activity-grid-is-transposed)) * (var(--hour-index, 0) + 2)
  );
  grid-row: calc(
    var(--activity-grid-is-transposed) * (var(--hour-index, 0) + 2) +
      (1 - var(--activity-grid-is-transposed)) * 1
  );
  position: sticky;
  top: var(--activity-grid-hour-label-sticky-top);
  left: var(--activity-grid-hour-label-sticky-left);
  z-index: calc(3 - var(--activity-grid-is-transposed, 0));
  background-color: var(--background);
  box-shadow:
    var(--activity-grid-cell-gap, 4px) 0 0 var(--background),
    0 var(--activity-grid-cell-gap, 4px) 0 var(--background),
    var(--activity-grid-cell-gap, 4px)
      var(--activity-grid-cell-gap, 4px) 0 var(--background);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--activity-grid-hour-label-font-size);
  line-height: 1;
  color: var(--foreground-muted);
  font-variant-numeric: tabular-nums;
`

const StyledActivityHeatmapHourCell = styled.div`
  grid-column: calc(
    var(--activity-grid-is-transposed) * (var(--day-index, 0) + 2) +
      (1 - var(--activity-grid-is-transposed)) * (var(--hour-index, 0) + 2)
  );
  grid-row: calc(
    var(--activity-grid-is-transposed) * (var(--hour-index, 0) + 2) +
      (1 - var(--activity-grid-is-transposed)) * (var(--day-index, 0) + 2)
  );
  position: relative;
  width: var(--activity-grid-cell-size);
  height: var(--activity-grid-cell-size);
  --top-left-corner-radius-factor: calc(
    1 - var(--is-monday-cell, 0) * (1 - var(--is-first-hour-cell-of-day, 0))
  );
  --bottom-right-corner-radius-factor: calc(
    1 - var(--is-monday-cell, 0) * (1 - var(--is-last-hour-cell-of-day, 0))
  );
  border-top-left-radius: calc(4px * var(--top-left-corner-radius-factor));
  border-top-right-radius: calc(
    4px *
      (
        var(--activity-grid-is-transposed, 0) *
          var(--top-left-corner-radius-factor) +
        (1 - var(--activity-grid-is-transposed, 0)) *
          var(--bottom-right-corner-radius-factor)
      )
  );
  border-bottom-right-radius: calc(
    4px * var(--bottom-right-corner-radius-factor)
  );
  border-bottom-left-radius: calc(
    4px *
      (
        var(--activity-grid-is-transposed, 0) *
          var(--bottom-right-corner-radius-factor) +
        (1 - var(--activity-grid-is-transposed, 0)) *
          var(--top-left-corner-radius-factor)
      )
  );
  background-color: var(--cell-background-color, var(--empty-cell-color));
`

const ActivityHeatmapMondayCellConnector = styled.div`
  position: absolute;
  left: calc((1 - var(--activity-grid-is-transposed, 0)) * 100%);
  top: calc(var(--activity-grid-is-transposed, 0) * 100%);
  width: calc(
    var(--activity-grid-is-transposed, 0) * 100% +
      (1 - var(--activity-grid-is-transposed, 0)) *
        var(--activity-grid-cell-gap, 4px)
  );
  height: calc(
    var(--activity-grid-is-transposed, 0) * var(--activity-grid-cell-gap, 4px) +
      (1 - var(--activity-grid-is-transposed, 0)) * 100%
  );
  background-color: var(--empty-cell-color);
`

const ActivityHeatmapMondayActiveHourSquare = styled.div`
  position: absolute;
  inset: 0;
  z-index: 1;
  border-radius: 4px;
  background-color: var(--active-hour-cell-color, var(--empty-cell-color));
`

const ActivityHeatmapCaptionRow = styled.figcaption`
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--activity-grid-caption-gap);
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
