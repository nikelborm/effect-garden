import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient'
import * as Cause from 'effect/Cause'
import * as Config from 'effect/Config'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Path from 'effect/Path'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqlSchema from 'effect/sql/SqlSchema'

import {
  activityGridDayCount,
  activityGridHoursPerDayCount,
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

const hourlyActivityCellSchema = Schema.Struct({
  dateIsoDay: Schema.String,
  hourOfDay: Schema.Finite,
  messageCount: Schema.Finite,
  typedCharacterCount: Schema.Finite,
})

const activityGridDaySchema = Schema.Struct({
  dateIsoDay: Schema.String,
  dayOfMonthLabel: Schema.String,
  monthLabel: Schema.String,
  weekdayLabel: Schema.String,
  cells: Schema.Array(hourlyActivityCellSchema),
})

const openCodeActivityGridAggregateSchema = Schema.Struct({
  totalMessageCount: Schema.Finite,
  totalTypedCharacterCount: Schema.Finite,
  maximumMessageCountInAnHour: Schema.Finite,
  maximumTypedCharacterCountInAnHour: Schema.Finite,
  days: Schema.Array(activityGridDaySchema),
})

const openCodeActivityGridAggregateRowSchema = Schema.Struct({
  payload: Schema.fromJsonString(openCodeActivityGridAggregateSchema),
}).pipe(
  Schema.decodeTo(
    openCodeActivityGridAggregateSchema,
    SchemaTransformation.transform({
      decode: row => row.payload,
      encode: payload => ({ payload }),
    }),
  ),
)

const openCodeTableNameRowSchema = Schema.Struct({
  name: Schema.String,
})

const openCodeWindowRequestSchema = Schema.Struct({
  windowStartEpochMilliseconds: Schema.Finite,
  windowEndExclusiveEpochMilliseconds: Schema.Finite,
  activityGridDayCount: Schema.Finite,
  activityGridHoursPerDayCount: Schema.Finite,
  userMessageSource: Schema.Literals(['v2', 'legacy']),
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

// The calendar and bucketing CTEs in the query below derive Moscow days
// and hours in SQL with a fixed '+3 hours' shift: Europe/Moscow has stayed
// at UTC+3 with no DST since 2014, matching openCodeActivityTimeZoneId.
// The window bounds themselves are still computed in TS from that time
// zone (see getActivityGridData).
const findOpenCodeActivityGridAggregate = SqlSchema.findOne({
  Request: openCodeWindowRequestSchema,
  Result: openCodeActivityGridAggregateRowSchema,
  execute: request =>
    SqlClient.SqlClient.use(sql => {
      // SQLite resolves table names when a statement is prepared, so a
      // query mentioning a missing table fails even in a branch that would
      // not run. The source-table CTE therefore has to be picked here in
      // TS (from the tables that exist); the shared rest is composed below.
      const perMessageCte =
        request.userMessageSource === 'v2'
          ? sql`
              per_message AS (
                SELECT
                  time_created AS time_created_epoch_milliseconds,
                  COALESCE(length(json_extract(data, '$.text')), 0) AS typed_character_count_of_message
                FROM session_message
                WHERE type = 'user'
                  AND time_created >= ${request.windowStartEpochMilliseconds}
                  AND time_created < ${request.windowEndExclusiveEpochMilliseconds}
              )
            `
          : sql`
              per_message AS (
                SELECT
                  m.time_created AS time_created_epoch_milliseconds,
                  COALESCE(SUM(CASE
                    WHEN json_extract(p.data, '$.type') = 'text'
                    THEN length(json_extract(p.data, '$.text'))
                  END), 0) AS typed_character_count_of_message
                FROM message m
                JOIN part p ON p.message_id = m.id
                WHERE json_extract(m.data, '$.role') = 'user'
                  AND m.time_created >= ${request.windowStartEpochMilliseconds}
                  AND m.time_created < ${request.windowEndExclusiveEpochMilliseconds}
                GROUP BY m.id, m.time_created
              )
            `

      return sql`
          WITH RECURSIVE
          ${perMessageCte},
          hourly_activity AS (
            SELECT
              strftime('%Y-%m-%d', time_created_epoch_milliseconds / 1000, 'unixepoch', '+3 hours') AS date_iso_day,
              CAST(strftime('%H', time_created_epoch_milliseconds / 1000, 'unixepoch', '+3 hours') AS INTEGER) AS hour_of_day,
              COUNT(*) AS message_count,
              SUM(typed_character_count_of_message) AS typed_character_count
            FROM per_message
            GROUP BY date_iso_day, hour_of_day
          ),
          days(day_offset, date_iso_day) AS (
            SELECT
              0,
              date(${request.windowStartEpochMilliseconds} / 1000, 'unixepoch', '+3 hours')
            UNION ALL
            SELECT
              day_offset + 1,
              date(date_iso_day, '+1 day')
            FROM days
            WHERE day_offset < ${request.activityGridDayCount - 1}
          ),
          hours(hour_of_day) AS (
            SELECT 0
            UNION ALL
            SELECT hour_of_day + 1
            FROM hours
            WHERE hour_of_day < ${request.activityGridHoursPerDayCount - 1}
          ),
          cells AS (
            SELECT
              days.day_offset AS day_offset,
              days.date_iso_day AS date_iso_day,
              strftime('%d', days.date_iso_day) AS day_of_month_label,
              strftime('%m', days.date_iso_day) AS month_label,
              CASE strftime('%w', days.date_iso_day)
                WHEN '0' THEN 'Su'
                WHEN '1' THEN 'Mo'
                WHEN '2' THEN 'Tu'
                WHEN '3' THEN 'We'
                WHEN '4' THEN 'Th'
                WHEN '5' THEN 'Fr'
                ELSE 'Sa'
              END AS weekday_label,
              hours.hour_of_day AS hour_of_day,
              COALESCE(hourly_activity.message_count, 0) AS message_count,
              COALESCE(hourly_activity.typed_character_count, 0) AS typed_character_count
            FROM days
            CROSS JOIN hours
            LEFT JOIN hourly_activity
              ON hourly_activity.date_iso_day = days.date_iso_day
              AND hourly_activity.hour_of_day = hours.hour_of_day
          ),
          totals AS (
            SELECT
              COALESCE(SUM(message_count), 0) AS total_message_count,
              COALESCE(SUM(typed_character_count), 0) AS total_typed_character_count,
              COALESCE(MAX(message_count), 0) AS maximum_message_count_in_an_hour,
              COALESCE(MAX(typed_character_count), 0) AS maximum_typed_character_count_in_an_hour
            FROM cells
          ),
          days_with_labels AS (
            SELECT DISTINCT
              day_offset,
              date_iso_day,
              day_of_month_label,
              month_label,
              weekday_label
            FROM cells
          )
          SELECT json_object(
            'totalMessageCount', (SELECT total_message_count FROM totals),
            'totalTypedCharacterCount', (SELECT total_typed_character_count FROM totals),
            'maximumMessageCountInAnHour', (SELECT maximum_message_count_in_an_hour FROM totals),
            'maximumTypedCharacterCountInAnHour', (SELECT maximum_typed_character_count_in_an_hour FROM totals),
            'days', json((
              SELECT json_group_array(json_object(
                'dateIsoDay', date_iso_day,
                'dayOfMonthLabel', day_of_month_label,
                'monthLabel', month_label,
                'weekdayLabel', weekday_label,
                'cells', json((
                  SELECT json_group_array(json_object(
                    'dateIsoDay', cells_of_day.date_iso_day,
                    'hourOfDay', cells_of_day.hour_of_day,
                    'messageCount', cells_of_day.message_count,
                    'typedCharacterCount', cells_of_day.typed_character_count
                  ) ORDER BY cells_of_day.hour_of_day)
                  FROM cells AS cells_of_day
                  WHERE cells_of_day.day_offset = days_with_labels.day_offset
                ))
              ) ORDER BY day_offset)
              FROM days_with_labels
            ))
          ) AS payload
      `
    }),
})

const padTwoDigits = (value: number): string => String(value).padStart(2, '0')

const readActivityGridAggregateInWindow = Effect.fn(
  'readActivityGridAggregateInWindow',
)(function* (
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
  const hasSessionMessage = existingTableNames.has('session_message')
  const hasPartAndMessage =
    existingTableNames.has('message') && existingTableNames.has('part')

  if (!hasSessionMessage && !hasPartAndMessage)
    return yield* Effect.die(
      new Error(
        'The OpenCode database has neither a v2 session_message table nor legacy message/part tables',
      ),
    )

  return yield* findOpenCodeActivityGridAggregate({
    windowStartEpochMilliseconds,
    windowEndExclusiveEpochMilliseconds,
    activityGridDayCount,
    activityGridHoursPerDayCount,
    userMessageSource: hasSessionMessage ? 'v2' : 'legacy',
  })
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

  const activityGridAggregate = yield* readActivityGridAggregateInWindow(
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

  const hourOfNowInMoscow = DateTime.getPart(nowInMoscowTimeZone, 'hour')
  const minuteOfNowInMoscow = DateTime.getPart(nowInMoscowTimeZone, 'minute')

  return {
    days: activityGridAggregate.days,
    generatedAtLabel: `${padTwoDigits(hourOfNowInMoscow)}:${padTwoDigits(minuteOfNowInMoscow)} MSK`,
    totalMessageCount: activityGridAggregate.totalMessageCount,
    totalTypedCharacterCount: activityGridAggregate.totalTypedCharacterCount,
    maximumMessageCountInAnHour:
      activityGridAggregate.maximumMessageCountInAnHour,
    maximumTypedCharacterCountInAnHour:
      activityGridAggregate.maximumTypedCharacterCountInAnHour,
    openCodeDatabaseFilePath,
  }
})
