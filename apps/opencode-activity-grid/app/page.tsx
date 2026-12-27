import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Path from 'effect/Path'

import { ActivityDashboard } from './components/ActivityDashboard.tsx'
import {
  getActivityGridData,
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
    // The full failure (including the database path in its cause) stays in
    // the server log; the client only ever gets a path-free message.
    console.error(squashedFailure)
    const loadFailureMessage =
      squashedFailure instanceof OpenCodeActivityReadError
        ? squashedFailure.message
        : 'Failed to read my OpenCode messages. Is OpenCode installed here, or set OPENCODE_DB_PATH to its database file?'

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
