import type * as Cause from 'effect/Cause'
import * as Schema from 'effect/Schema'

import { wrapBaseClassSoSubclassesReceiveBoundStatics } from './wrapBaseClassSoSubclassesReceiveBoundStatics.ts'

// Per-module errors live next to the code that raises them, built on the
// shared `TaggedMessageError` factory below. This module also formats a
// cause chain for CLI/log lines, where printing just the outer message
// would hide the underlying failure kept in `.cause`.
const interpolateMessage = (
  strings: TemplateStringsArray,
  ...values: ReadonlyArray<unknown>
): string =>
  strings.reduce(
    (message, chunk, index) =>
      message + chunk + (index < values.length ? String(values[index]) : ''),
    '',
  )

const fields = {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.ErrorInstance()),
}

// Tagging a generic `Self` only resolves once the concrete subclass
// supplies it, so the factory casts to the `Class` it will produce, and
// names that class (plus the statics) explicitly for declaration emit.
export type TaggedMessageErrorClass<
  Self,
  Tag extends string,
  // biome-ignore lint/complexity/noBannedTypes: mirrors `Schema.Class`'s `Brand = {}`
  Brand = {},
> = Schema.Class<
  Self,
  Schema.TaggedStruct<Tag, typeof fields>,
  Cause.YieldableError & Brand
> & {
  fromMessage(
    strings: TemplateStringsArray,
    ...values: ReadonlyArray<unknown>
  ): Self
  passthroughCause(
    strings: TemplateStringsArray,
    ...values: ReadonlyArray<unknown>
  ): (cause: Error) => Self
  fromUnknownCause(cause: unknown): Self
}

// Statics are methods, not arrow fields, so `this.make` builds the concrete
// subclass. Wrapping the class binds them to whichever subclass they are
// accessed through, so they can be passed by reference (e.g.
// `catch: SubscriptionError.fromUnknownCause`) instead of wrapped in an
// arrow at every call site. The base is cast through the unbranded class so
// a generic `Brand` can stay unconstrained, like `Schema.Class`'s; the
// wrapped result is cast back to the branded class. The brand is type-only.
export const TaggedMessageError =
  <
    Self,
    // biome-ignore lint/complexity/noBannedTypes: mirrors `Schema.Class`'s `Brand = {}`
    Brand = {},
  >() =>
  <Tag extends string>(tag: Tag): TaggedMessageErrorClass<Self, Tag, Brand> =>
    wrapBaseClassSoSubclassesReceiveBoundStatics(
      class extends (Schema.TaggedError<Self, Brand>()(
        tag,
        fields,
      ) as unknown as TaggedMessageErrorClass<Self, Tag>) {
        static override fromMessage(
          strings: TemplateStringsArray,
          ...values: ReadonlyArray<unknown>
        ): Self {
          return this.make({
            message: interpolateMessage(strings, ...values),
          })
        }

        static override passthroughCause(
          strings: TemplateStringsArray,
          ...values: ReadonlyArray<unknown>
        ): (cause: Error) => Self {
          const message = interpolateMessage(strings, ...values)
          return (cause: Error) => this.make({ message, cause })
        }

        static override fromUnknownCause(cause: unknown): Self {
          return this.make({
            message: cause instanceof Error ? cause.message : 'Unknown err',
            cause: cause instanceof Error ? cause : new Error(String(cause)),
          })
        }
      },
    ) as TaggedMessageErrorClass<Self, Tag, Brand>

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
