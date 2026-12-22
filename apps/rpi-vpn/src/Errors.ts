// Per-module errors live next to the code that raises them (`ConfigError`
// in Config.ts, `SubscriptionError` in Subscription.ts, ...). This module
// only formats a cause chain for CLI/log lines, where printing just the
// outer message would hide the underlying failure kept in `.cause`.
export const formatErrorChain = (cause: unknown): string => {
  const messages: Array<string> = []
  let current: unknown = cause
  while (current instanceof Error) {
    if (messages.at(-1) !== current.message) messages.push(current.message)
    const next: unknown = current.cause
    if (next === current) break
    current = next
  }
  return messages.length > 0 ? messages.join(': ') : String(cause)
}
