import * as Data from 'effect/Data'

// Single error type for the whole manager: untagged `Error` values merge in
// the failure channel and lose all distinction, so every failure is tagged
// and keeps its underlying cause.
export class RpiVpnError extends Data.TaggedError('RpiVpnError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

export const toRpiVpnError = (cause: unknown): RpiVpnError =>
  cause instanceof RpiVpnError
    ? cause
    : new RpiVpnError({
        message: cause instanceof Error ? cause.message : String(cause),
        cause,
      })
