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

const slightActivityColorRedComponent = 22
const slightActivityColorGreenComponent = 83
const slightActivityColorBlueComponent = 45
const mostActivityColorRedComponent = 57
const mostActivityColorGreenComponent = 211
const mostActivityColorBlueComponent = 83

const interpolateColorComponent = (
  slightActivityComponent: number,
  mostActivityComponent: number,
  activityIntensity: number,
): number =>
  Math.round(
    slightActivityComponent +
      (mostActivityComponent - slightActivityComponent) * activityIntensity,
  )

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

  // Square-root scaling keeps hours with a tiny bit of activity visibly
  // (slightly) green instead of washing them out against the busiest hour,
  // while the busiest hour still reaches the strongest green.
  const activityIntensity = Math.sqrt(
    activityValueInThisHour / maximumActivityValueInAnyHour,
  )

  return `rgb(${interpolateColorComponent(slightActivityColorRedComponent, mostActivityColorRedComponent, activityIntensity)}, ${interpolateColorComponent(slightActivityColorGreenComponent, mostActivityColorGreenComponent, activityIntensity)}, ${interpolateColorComponent(slightActivityColorBlueComponent, mostActivityColorBlueComponent, activityIntensity)})`
}

export const activityIntensityLegendCellBackgroundColors: ReadonlyArray<string> =
  [
    emptyActivityCellColor,
    'rgb(28, 107, 55)',
    'rgb(35, 143, 65)',
    'rgb(44, 175, 74)',
    'rgb(57, 211, 83)',
  ]
