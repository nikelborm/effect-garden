import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import {
  type ActivityGridData,
  type ActivityGridDay,
  activityGridDayCount,
  activityGridHoursPerDayCount,
  type HourlyActivityCell,
  openCodeActivityTimeZoneId,
} from '../domain/activityGrid.ts'

// @effect-diagnostics-next-line schemaClassMissingBrand:off
export class OpenCodeActivityReadError extends Schema.TaggedError<OpenCodeActivityReadError>()(
  'OpenCodeActivityReadError',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {
  declare protected '~brand~': never
}

export const getOpenCodeDatabaseFilePath = (): string =>
  // biome-ignore lint/complexity/useLiteralKeys: OPENCODE_DB_PATH is an index-signature env var, so TS requires bracket access here
  process.env['OPENCODE_DB_PATH'] ??
  join(homedir(), '.local', 'share', 'opencode', 'opencode.db')

const openCodeUserMessageRowSchema = Schema.Struct({
  time_created: Schema.Finite,
  data: Schema.String,
})

const openCodeLegacyUserMessagePartRowSchema = Schema.Struct({
  message_id: Schema.String,
  time_created: Schema.Finite,
  data: Schema.String,
})

const openCodeTableNameRowSchema = Schema.Struct({
  name: Schema.String,
})

const openCodeV2UserMessageDataSchema = Schema.StructWithRest(
  Schema.Struct({
    text: Schema.optional(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)

const openCodeLegacyPartDataSchema = Schema.StructWithRest(
  Schema.Struct({
    type: Schema.String,
    text: Schema.optional(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)

const monthLabels = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

const padTwoDigits = (value: number): string => String(value).padStart(2, '0')

interface OpenCodeUserMessageInWindow {
  readonly timeCreatedEpochMilliseconds: number
  readonly typedCharacterCountOfMessage: number
  readonly messageId: string
}

const readUserMessagesInWindowWithDatabaseSync = (
  openCodeDatabaseFilePath: string,
  windowStartEpochMilliseconds: number,
  windowEndExclusiveEpochMilliseconds: number,
): ReadonlyArray<OpenCodeUserMessageInWindow> => {
  const openCodeDatabase = new DatabaseSync(openCodeDatabaseFilePath, {
    readOnly: true,
    timeout: 5_000,
  })

  try {
    const existingTableNameRows = openCodeDatabase
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_message', 'message', 'part')",
      )
      .all()
      .map(
        row => Schema.decodeUnknownSync(openCodeTableNameRowSchema)(row).name,
      )
    const existingTableNames = new Set(existingTableNameRows)

    // The v2 `session_message` table is a superset of the legacy `message` /
    // `part` tables (old rows were migrated into it with the same ids), so
    // reading both would count migrated messages twice. Only fall back to
    // the legacy tables when there is no v2 table at all.
    if (existingTableNames.has('session_message')) {
      const openCodeUserMessageRows = openCodeDatabase
        .prepare(
          "SELECT time_created, data FROM session_message WHERE type = 'user' AND time_created >= ? AND time_created < ? ORDER BY time_created",
        )
        .all(windowStartEpochMilliseconds, windowEndExclusiveEpochMilliseconds)
        .map(row => Schema.decodeUnknownSync(openCodeUserMessageRowSchema)(row))

      return openCodeUserMessageRows.map((openCodeUserMessageRow, rowIndex) => {
        const openCodeUserMessageData = Schema.decodeUnknownSync(
          openCodeV2UserMessageDataSchema,
        )(JSON.parse(openCodeUserMessageRow.data) as unknown)

        return {
          messageId: `v2-user-message-${rowIndex}-${openCodeUserMessageRow.time_created}`,
          timeCreatedEpochMilliseconds: openCodeUserMessageRow.time_created,
          typedCharacterCountOfMessage: Array.from(
            openCodeUserMessageData.text ?? '',
          ).length,
        }
      })
    }

    if (existingTableNames.has('message') && existingTableNames.has('part')) {
      const openCodeLegacyUserMessagePartRows = openCodeDatabase
        .prepare(
          "SELECT m.id AS message_id, m.time_created AS time_created, p.data AS data FROM message m JOIN part p ON p.message_id = m.id WHERE json_extract(m.data, '$.role') = 'user' AND m.time_created >= ? AND m.time_created < ? ORDER BY m.time_created, p.id",
        )
        .all(windowStartEpochMilliseconds, windowEndExclusiveEpochMilliseconds)
        .map(row =>
          Schema.decodeUnknownSync(openCodeLegacyUserMessagePartRowSchema)(row),
        )

      const typedCharacterCountByMessageId = new Map<string, number>()
      const timeCreatedByMessageId = new Map<string, number>()

      for (const openCodeLegacyUserMessagePartRow of openCodeLegacyUserMessagePartRows) {
        timeCreatedByMessageId.set(
          openCodeLegacyUserMessagePartRow.message_id,
          openCodeLegacyUserMessagePartRow.time_created,
        )

        const openCodeLegacyPartData = Schema.decodeUnknownSync(
          openCodeLegacyPartDataSchema,
        )(JSON.parse(openCodeLegacyUserMessagePartRow.data) as unknown)

        if (openCodeLegacyPartData.type !== 'text') continue

        typedCharacterCountByMessageId.set(
          openCodeLegacyUserMessagePartRow.message_id,
          (typedCharacterCountByMessageId.get(
            openCodeLegacyUserMessagePartRow.message_id,
          ) ?? 0) + Array.from(openCodeLegacyPartData.text ?? '').length,
        )
      }

      return Array.from(timeCreatedByMessageId.entries()).map(
        ([messageId, timeCreatedEpochMilliseconds]) => ({
          messageId,
          timeCreatedEpochMilliseconds,
          typedCharacterCountOfMessage:
            typedCharacterCountByMessageId.get(messageId) ?? 0,
        }),
      )
    }

    throw new Error(
      'The OpenCode database has neither a v2 session_message table nor legacy message/part tables',
    )
  } finally {
    openCodeDatabase.close()
  }
}

const getMoscowDayAndHourOfEpochMilliseconds = (
  epochMilliseconds: number,
): { readonly dateIsoDay: string; readonly hourOfDay: number } => {
  const dateTimeInMoscowTimeZone = DateTime.setZoneNamedUnsafe(
    DateTime.makeUnsafe(epochMilliseconds),
    openCodeActivityTimeZoneId,
  )
  const yearOfMessageInMoscow = DateTime.getPart(
    dateTimeInMoscowTimeZone,
    'year',
  )
  const monthOfMessageInMoscow = DateTime.getPart(
    dateTimeInMoscowTimeZone,
    'month',
  )
  const dayOfMessageInMoscow = DateTime.getPart(dateTimeInMoscowTimeZone, 'day')
  const hourOfMessageInMoscow = DateTime.getPart(
    dateTimeInMoscowTimeZone,
    'hour',
  )

  return {
    dateIsoDay: `${yearOfMessageInMoscow}-${padTwoDigits(monthOfMessageInMoscow)}-${padTwoDigits(dayOfMessageInMoscow)}`,
    hourOfDay: hourOfMessageInMoscow,
  }
}

const makeEmptyCellOfDay = (
  dateIsoDay: string,
  hourOfDay: number,
): HourlyActivityCell => ({
  dateIsoDay,
  hourOfDay,
  messageCount: 0,
  typedCharacterCount: 0,
})

export const getActivityGridData = Effect.fn('getActivityGridData')(
  function* (): Effect.fn.Return<ActivityGridData, OpenCodeActivityReadError> {
    const openCodeDatabaseFilePath = getOpenCodeDatabaseFilePath()

    const nowDateTime = yield* DateTime.now
    const nowInMoscowTimeZone = DateTime.setZoneNamedUnsafe(
      nowDateTime,
      openCodeActivityTimeZoneId,
    )
    const startOfTodayInMoscowTimeZone = DateTime.startOf(
      nowInMoscowTimeZone,
      'day',
    )
    const windowStartDateTime = DateTime.add(startOfTodayInMoscowTimeZone, {
      days: -(activityGridDayCount - 1),
    })
    const windowEndExclusiveDateTime = DateTime.add(
      startOfTodayInMoscowTimeZone,
      { days: 1 },
    )

    const windowStartEpochMilliseconds = windowStartDateTime.epochMilliseconds
    const windowEndExclusiveEpochMilliseconds =
      windowEndExclusiveDateTime.epochMilliseconds

    const daysOfWindow: ActivityGridDay[] = []
    const cellsByDateIsoDayAndHour = new Map<
      string,
      { messageCount: number; typedCharacterCount: number }
    >()

    for (let dayOffset = 0; dayOffset < activityGridDayCount; dayOffset++) {
      const dateTimeOfDayInWindow = DateTime.add(windowStartDateTime, {
        days: dayOffset,
      })
      const yearOfDayInWindow = DateTime.getPart(dateTimeOfDayInWindow, 'year')
      const monthOfDayInWindow = DateTime.getPart(
        dateTimeOfDayInWindow,
        'month',
      )
      const dayOfMonthInWindow = DateTime.getPart(dateTimeOfDayInWindow, 'day')
      const weekdayOfDayInWindow = DateTime.getPart(
        dateTimeOfDayInWindow,
        'weekDay',
      )
      const dateIsoDay = `${yearOfDayInWindow}-${padTwoDigits(monthOfDayInWindow)}-${padTwoDigits(dayOfMonthInWindow)}`

      daysOfWindow.push({
        dateIsoDay,
        dayLabel: `${monthLabels[monthOfDayInWindow - 1] ?? ''} ${dayOfMonthInWindow}`,
        weekdayLabel: weekdayLabels[weekdayOfDayInWindow] ?? '',
        cells: Array.from(
          { length: activityGridHoursPerDayCount },
          (_, hourOfDay) => makeEmptyCellOfDay(dateIsoDay, hourOfDay),
        ),
      })
    }

    const userMessagesInWindow = yield* Effect.try({
      try: () =>
        readUserMessagesInWindowWithDatabaseSync(
          openCodeDatabaseFilePath,
          windowStartEpochMilliseconds,
          windowEndExclusiveEpochMilliseconds,
        ),
      catch: error =>
        new OpenCodeActivityReadError({
          message: `Failed to read my OpenCode messages from ${openCodeDatabaseFilePath}. Is OpenCode installed here, or set OPENCODE_DB_PATH to its database file?`,
          cause: error,
        }),
    })

    for (const userMessageInWindow of userMessagesInWindow) {
      const { dateIsoDay, hourOfDay } = getMoscowDayAndHourOfEpochMilliseconds(
        userMessageInWindow.timeCreatedEpochMilliseconds,
      )
      const cellKey = `${dateIsoDay}T${padTwoDigits(hourOfDay)}`
      const accumulatedCell = cellsByDateIsoDayAndHour.get(cellKey) ?? {
        messageCount: 0,
        typedCharacterCount: 0,
      }

      cellsByDateIsoDayAndHour.set(cellKey, {
        messageCount: accumulatedCell.messageCount + 1,
        typedCharacterCount:
          accumulatedCell.typedCharacterCount +
          userMessageInWindow.typedCharacterCountOfMessage,
      })
    }

    let totalMessageCount = 0
    let totalTypedCharacterCount = 0
    let maximumMessageCountInAnHour = 0
    let maximumTypedCharacterCountInAnHour = 0

    const filledDaysOfWindow = daysOfWindow.map(dayOfWindow => ({
      ...dayOfWindow,
      cells: dayOfWindow.cells.map(cellOfDay => {
        const accumulatedCell = cellsByDateIsoDayAndHour.get(
          `${cellOfDay.dateIsoDay}T${padTwoDigits(cellOfDay.hourOfDay)}`,
        )
        const filledCell: HourlyActivityCell = {
          ...cellOfDay,
          messageCount: accumulatedCell?.messageCount ?? 0,
          typedCharacterCount: accumulatedCell?.typedCharacterCount ?? 0,
        }

        totalMessageCount += filledCell.messageCount
        totalTypedCharacterCount += filledCell.typedCharacterCount
        maximumMessageCountInAnHour = Math.max(
          maximumMessageCountInAnHour,
          filledCell.messageCount,
        )
        maximumTypedCharacterCountInAnHour = Math.max(
          maximumTypedCharacterCountInAnHour,
          filledCell.typedCharacterCount,
        )

        return filledCell
      }),
    }))

    const hourOfNowInMoscow = DateTime.getPart(nowInMoscowTimeZone, 'hour')
    const minuteOfNowInMoscow = DateTime.getPart(nowInMoscowTimeZone, 'minute')

    return {
      days: filledDaysOfWindow,
      generatedAtLabel: `${padTwoDigits(hourOfNowInMoscow)}:${padTwoDigits(minuteOfNowInMoscow)} MSK`,
      totalMessageCount,
      totalTypedCharacterCount,
      maximumMessageCountInAnHour,
      maximumTypedCharacterCountInAnHour,
      openCodeDatabaseFilePath,
    }
  },
)
