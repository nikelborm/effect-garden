export const activityGridDayCount = 56 as const
export const activityGridHoursPerDayCount = 24 as const
export const openCodeActivityTimeZoneId = 'Europe/Moscow' as const

export type ActivityMetric = 'messages' | 'characters'

export interface HourlyActivityCell {
  readonly dateIsoDay: string
  readonly hourOfDay: number
  readonly messageCount: number
  readonly typedCharacterCount: number
}

export interface ActivityGridDay {
  readonly dateIsoDay: string
  readonly dayOfMonthLabel: string
  readonly monthLabel: string
  readonly weekdayLabel: string
  readonly cells: ReadonlyArray<HourlyActivityCell>
}

export interface ActivityGridData {
  readonly days: ReadonlyArray<ActivityGridDay>
  readonly generatedAtLabel: string
  readonly totalMessageCount: number
  readonly totalTypedCharacterCount: number
  readonly maximumMessageCountInAnHour: number
  readonly maximumTypedCharacterCountInAnHour: number
  readonly openCodeDatabaseFilePath: string
}

export const emptyActivityCellColor = '#2e3330' as const

const emptyActivityColorRedComponent = 46
const emptyActivityColorGreenComponent = 51
const emptyActivityColorBlueComponent = 48
const mostActivityColorRedComponent = 57
const mostActivityColorGreenComponent = 211
const mostActivityColorBlueComponent = 83

const interpolateColorComponent = (
  emptyActivityComponent: number,
  mostActivityComponent: number,
  activityIntensity: number,
): number =>
  Math.round(
    emptyActivityComponent +
      (mostActivityComponent - emptyActivityComponent) * activityIntensity,
  )

const getCellBackgroundColorForActivityIntensity = (
  activityIntensity: number,
): string =>
  `rgb(${interpolateColorComponent(emptyActivityColorRedComponent, mostActivityColorRedComponent, activityIntensity)}, ${interpolateColorComponent(emptyActivityColorGreenComponent, mostActivityColorGreenComponent, activityIntensity)}, ${interpolateColorComponent(emptyActivityColorBlueComponent, mostActivityColorBlueComponent, activityIntensity)})`

export const getHourlyActivityCellBackgroundColor = (
  cell: HourlyActivityCell,
  activityMetric: ActivityMetric,
  activityGridData: ActivityGridData,
): string => {
  const activityValueInThisHour =
    activityMetric === 'messages' ? cell.messageCount : cell.typedCharacterCount
  const maximumActivityValueInAnyHour =
    activityMetric === 'messages'
      ? activityGridData.maximumMessageCountInAnHour
      : activityGridData.maximumTypedCharacterCountInAnHour

  if (activityValueInThisHour === 0 || maximumActivityValueInAnyHour === 0)
    return emptyActivityCellColor

  // Square-root scaling lifts hours with a tiny bit of activity slightly
  // off the empty gray, while the busiest hour still reaches the strongest
  // green.
  const activityIntensity = Math.sqrt(
    activityValueInThisHour / maximumActivityValueInAnyHour,
  )

  return getCellBackgroundColorForActivityIntensity(activityIntensity)
}

export const activityIntensityLegendCellBackgroundColors: ReadonlyArray<string> =
  [
    emptyActivityCellColor,
    getCellBackgroundColorForActivityIntensity(0.25),
    getCellBackgroundColorForActivityIntensity(0.5),
    getCellBackgroundColorForActivityIntensity(0.75),
    getCellBackgroundColorForActivityIntensity(1),
  ]
