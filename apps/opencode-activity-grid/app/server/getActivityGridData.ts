import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient'
import * as Cause from 'effect/Cause'
import * as Config from 'effect/Config'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqlSchema from 'effect/sql/SqlSchema'

import {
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

export const getOpenCodeDatabaseFilePath = Effect.gen(function* () {
  const path = yield* Path.Path

  const openCodeDatabasePathFromEnvironment = yield* Config.option(
    Config.String('OPENCODE_DB_PATH'),
  )
  if (Option.isSome(openCodeDatabasePathFromEnvironment))
    return openCodeDatabasePathFromEnvironment.value

  const homeDirectory = yield* Config.String('HOME')

  return path.join(homeDirectory, '.local', 'share', 'opencode', 'opencode.db')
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

const openCodeUserMessageRowSchema = Schema.Struct({
  time_created: Schema.Finite,
  data: Schema.fromJsonString(openCodeV2UserMessageDataSchema),
})

const openCodeLegacyUserMessagePartRowSchema = Schema.Struct({
  message_id: Schema.String,
  time_created: Schema.Finite,
  data: Schema.fromJsonString(openCodeLegacyPartDataSchema),
})

const openCodeTableNameRowSchema = Schema.Struct({
  name: Schema.String,
})

const openCodeWindowRequestSchema = Schema.Struct({
  windowStartEpochMilliseconds: Schema.Finite,
  windowEndExclusiveEpochMilliseconds: Schema.Finite,
})

const findExistingTableNames = SqlSchema.findAll({
  Request: Schema.Struct({}),
  Result: openCodeTableNameRowSchema,
  execute: () =>
    SqlClient.SqlClient.use(
      sql =>
        sql`
          SELECT name
          FROM sqlite_master
          WHERE type = 'table'
            AND name IN ('session_message', 'message', 'part')
        `,
    ),
})

const findOpenCodeUserMessages = SqlSchema.findAll({
  Request: openCodeWindowRequestSchema,
  Result: openCodeUserMessageRowSchema,
  execute: request =>
    SqlClient.SqlClient.use(
      sql =>
        sql`
          SELECT time_created, data
          FROM session_message
          WHERE type = 'user'
            AND time_created >= ${request.windowStartEpochMilliseconds}
            AND time_created < ${request.windowEndExclusiveEpochMilliseconds}
          ORDER BY time_created
        `,
    ),
})

const findOpenCodeLegacyUserMessageParts = SqlSchema.findAll({
  Request: openCodeWindowRequestSchema,
  Result: openCodeLegacyUserMessagePartRowSchema,
  execute: request =>
    SqlClient.SqlClient.use(
      sql =>
        sql`
          SELECT
            m.id AS message_id,
            m.time_created AS time_created,
            p.data AS data
          FROM message m
          JOIN part p ON p.message_id = m.id
          WHERE json_extract(m.data, '$.role') = 'user'
            AND m.time_created >= ${request.windowStartEpochMilliseconds}
            AND m.time_created < ${request.windowEndExclusiveEpochMilliseconds}
          ORDER BY m.time_created, p.id
        `,
    ),
})

const weekdayLabels = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const

const padTwoDigits = (value: number): string => String(value).padStart(2, '0')

const readUserMessagesInWindow = Effect.fn('readUserMessagesInWindow')(
  function* (
    windowStartEpochMilliseconds: number,
    windowEndExclusiveEpochMilliseconds: number,
  ) {
    const existingTableNameRows = yield* findExistingTableNames({})
    const existingTableNames = new Set(
      existingTableNameRows.map(
        existingTableNameRow => existingTableNameRow.name,
      ),
    )

    // The v2 `session_message` table is a superset of the legacy `message` /
    // `part` tables (old rows were migrated into it with the same ids), so
    // reading both would count migrated messages twice. Only fall back to
    // the legacy tables when there is no v2 table at all.
    if (existingTableNames.has('session_message')) {
      const openCodeUserMessageRows = yield* findOpenCodeUserMessages({
        windowStartEpochMilliseconds,
        windowEndExclusiveEpochMilliseconds,
      })

      return openCodeUserMessageRows.map(
        (openCodeUserMessageRow, rowIndex) => ({
          messageId: `v2-user-message-${rowIndex}-${openCodeUserMessageRow.time_created}`,
          timeCreatedEpochMilliseconds: openCodeUserMessageRow.time_created,
          typedCharacterCountOfMessage: Array.from(
            openCodeUserMessageRow.data.text ?? '',
          ).length,
        }),
      )
    }

    if (existingTableNames.has('message') && existingTableNames.has('part')) {
      const openCodeLegacyUserMessagePartRows =
        yield* findOpenCodeLegacyUserMessageParts({
          windowStartEpochMilliseconds,
          windowEndExclusiveEpochMilliseconds,
        })

      const typedCharacterCountByMessageId = new Map<string, number>()
      const timeCreatedByMessageId = new Map<string, number>()

      for (const openCodeLegacyUserMessagePartRow of openCodeLegacyUserMessagePartRows) {
        timeCreatedByMessageId.set(
          openCodeLegacyUserMessagePartRow.message_id,
          openCodeLegacyUserMessagePartRow.time_created,
        )

        if (openCodeLegacyUserMessagePartRow.data.type !== 'text') continue

        typedCharacterCountByMessageId.set(
          openCodeLegacyUserMessagePartRow.message_id,
          (typedCharacterCountByMessageId.get(
            openCodeLegacyUserMessagePartRow.message_id,
          ) ?? 0) +
            Array.from(openCodeLegacyUserMessagePartRow.data.text ?? '').length,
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

    return yield* Effect.die(
      new Error(
        'The OpenCode database has neither a v2 session_message table nor legacy message/part tables',
      ),
    )
  },
)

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

export const getActivityGridData = Effect.gen(function* () {
  const openCodeDatabaseFilePath = yield* getOpenCodeDatabaseFilePath.pipe(
    Effect.mapError(
      cause =>
        new OpenCodeActivityReadError({
          message:
            'Failed to determine the OpenCode database file path. Is HOME set, or set OPENCODE_DB_PATH to the OpenCode database file?',
          cause,
        }),
    ),
  )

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
    const monthOfDayInWindow = DateTime.getPart(dateTimeOfDayInWindow, 'month')
    const dayOfMonthInWindow = DateTime.getPart(dateTimeOfDayInWindow, 'day')
    const weekdayOfDayInWindow = DateTime.getPart(
      dateTimeOfDayInWindow,
      'weekDay',
    )
    const dateIsoDay = `${yearOfDayInWindow}-${padTwoDigits(monthOfDayInWindow)}-${padTwoDigits(dayOfMonthInWindow)}`

    daysOfWindow.push({
      dateIsoDay,
      dayOfMonthLabel: padTwoDigits(dayOfMonthInWindow),
      monthLabel: padTwoDigits(monthOfDayInWindow),
      weekdayLabel: weekdayLabels[weekdayOfDayInWindow] ?? '',
      cells: Array.from(
        { length: activityGridHoursPerDayCount },
        (_, hourOfDay) => makeEmptyCellOfDay(dateIsoDay, hourOfDay),
      ),
    })
  }

  const userMessagesInWindow = yield* readUserMessagesInWindow(
    windowStartEpochMilliseconds,
    windowEndExclusiveEpochMilliseconds,
  ).pipe(
    Effect.provide(
      SqliteClient.layer({
        filename: openCodeDatabaseFilePath,
        readonly: true,
      }),
    ),
    Effect.catchCause(
      cause =>
        new OpenCodeActivityReadError({
          message: `Failed to read my OpenCode messages from ${openCodeDatabaseFilePath}. Is OpenCode installed here, or set OPENCODE_DB_PATH to its database file?`,
          cause: Cause.squash(cause),
        }),
    ),
  )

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
})
