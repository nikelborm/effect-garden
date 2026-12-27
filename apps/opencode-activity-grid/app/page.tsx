import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Path from 'effect/Path'

import { ActivityDashboard } from './components/ActivityDashboard.tsx'
import {
  getActivityGridData,
  getOpenCodeDatabaseFilePath,
  OpenCodeActivityReadError,
} from './server/getActivityGridData.ts'

// The grid must never be statically rendered: every visit re-runs the
// Effect program below, opens the OpenCode database read-only and counts
// the user messages that are already in it at that moment.
export const dynamic = 'force-dynamic'
export const revalidate = 0

export default async function ActivityPage() {
  const activityGridDataExit = await Effect.runPromiseExit(
    getActivityGridData.pipe(Effect.provide(Path.layer)),
  )

  if (Exit.isFailure(activityGridDataExit)) {
    const squashedFailure = Cause.squash(activityGridDataExit.cause)
    const triedOpenCodeDatabaseFilePathExit = Effect.runSyncExit(
      getOpenCodeDatabaseFilePath.pipe(Effect.provide(Path.layer)),
    )
    const triedOpenCodeDatabaseFilePath = Exit.isSuccess(
      triedOpenCodeDatabaseFilePathExit,
    )
      ? triedOpenCodeDatabaseFilePathExit.value
      : '(path unknown: OPENCODE_DB_PATH and HOME are both unset)'
    const loadFailureMessage =
      squashedFailure instanceof OpenCodeActivityReadError
        ? `${squashedFailure.message} (${String(squashedFailure.cause)})`
        : `${squashedFailure instanceof Error ? squashedFailure.message : String(squashedFailure)} Tried to read ${triedOpenCodeDatabaseFilePath}.`

    return (
      <ActivityDashboard
        _tag="ActivityGridDataLoadFailed"
        loadFailureMessage={loadFailureMessage}
      />
    )
  }

  return (
    <ActivityDashboard
      _tag="ActivityGridDataLoaded"
      activityGridData={activityGridDataExit.value}
    />
  )
}
