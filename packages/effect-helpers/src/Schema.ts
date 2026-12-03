/**
 * Schemas for built-in `Cause` errors.
 *
 * Ported from https://github.com/Effect-TS/effect/pull/10897.
 *
 * JSON shape is `{ _tag, message?: string }`, the same shape a
 * `Schema.TaggedError` with a `message` field encodes to. `message` is omitted
 * when the error was constructed without one. `UnknownError` also carries an
 * optional `cause`, encoded with `Schema.Defect()`.
 */
import * as Cause from 'effect/Cause'
import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'

type MessageError = {
  readonly message?: string | undefined
}

const messageSchema = <const Tag extends string>(tag: Tag) =>
  Schema.Struct({
    _tag: Schema.Literal(tag),
    message: Schema.optionalKey(Schema.String),
  })

const encodeMessage =
  <const Tag extends string>(tag: Tag) =>
  (error: MessageError) =>
    error.message === undefined
      ? { _tag: tag }
      : { _tag: tag, message: error.message }

const declareCauseError = <const Tag extends string, E extends MessageError>(
  tag: Tag,
  is: (u: unknown) => u is E,
  make: (message?: string) => E,
): Schema.declare<E> =>
  Schema.declare(is, {
    representation: {
      id: `@evadev/effect-helpers/${tag}`,
      payload: null,
    },
    toCode: () => ({
      runtime: `SchemaX.${tag}`,
      Type: `Cause.${tag}`,
      importDeclarations: [
        `import * as Cause from "effect/Cause"`,
        `import { Schema as SchemaX } from "@evadev/effect-helpers"`,
      ],
    }),
    expected: tag,
    toCodecJson: () =>
      Schema.link<E>()(
        messageSchema(tag),
        SchemaTransformation.transform({
          decode: encoded => make(encoded.message),
          encode: encodeMessage(tag),
        }),
      ),
  })

/**
 * Type-level representation of {@link TimeoutError}.
 *
 * @category models
 */
export interface TimeoutError extends Schema.declare<Cause.TimeoutError> {
  readonly Rebuild: TimeoutError
}

/**
 * Schema for `Cause.TimeoutError` values.
 *
 * **When to use**
 *
 * Use when a schema-defined error or value needs to carry a `TimeoutError`,
 * for example as the reason of a service error.
 *
 * **Details**
 *
 * The default JSON serializer encodes a `TimeoutError` as an object with
 * `_tag` and an optional `message`, and decodes that object back into a
 * `TimeoutError`.
 *
 * **Example** (Encoding a TimeoutError to JSON)
 *
 * ```ts
 * import { Cause, Schema } from "effect"
 * import { Schema as SchemaX } from "@evadev/effect-helpers"
 *
 * const codec = Schema.toCodecJson(SchemaX.TimeoutError)
 *
 * Schema.encodeSync(codec)(new Cause.TimeoutError("late"))
 * // => { _tag: "TimeoutError", message: "late" }
 * Cause.isTimeoutError(Schema.decodeSync(codec)({ _tag: "TimeoutError" }))
 * // => true
 * ```
 *
 * @category schemas
 */
export const TimeoutError: TimeoutError = declareCauseError(
  'TimeoutError',
  Cause.isTimeoutError,
  message => new Cause.TimeoutError(message),
) as TimeoutError

/**
 * Type-level representation of {@link NoSuchElementError}.
 *
 * @category models
 */
export interface NoSuchElementError
  extends Schema.declare<Cause.NoSuchElementError> {
  readonly Rebuild: NoSuchElementError
}

/**
 * Schema for `Cause.NoSuchElementError` values.
 *
 * **When to use**
 *
 * Use when a schema-defined error or value needs to carry a
 * `NoSuchElementError`, for example as the reason of a service error.
 *
 * **Details**
 *
 * The default JSON serializer encodes a `NoSuchElementError` as an object with
 * `_tag` and an optional `message`, and decodes that object back into a
 * `NoSuchElementError`.
 *
 * **Example** (Encoding a NoSuchElementError to JSON)
 *
 * ```ts
 * import { Cause, Schema } from "effect"
 * import { Schema as SchemaX } from "@evadev/effect-helpers"
 *
 * const codec = Schema.toCodecJson(SchemaX.NoSuchElementError)
 *
 * Schema.encodeSync(codec)(new Cause.NoSuchElementError("empty"))
 * // => { _tag: "NoSuchElementError", message: "empty" }
 * ```
 *
 * @category schemas
 */
export const NoSuchElementError: NoSuchElementError = declareCauseError(
  'NoSuchElementError',
  Cause.isNoSuchElementError,
  message => new Cause.NoSuchElementError(message),
) as NoSuchElementError

/**
 * Type-level representation of {@link IllegalArgumentError}.
 *
 * @category models
 */
export interface IllegalArgumentError
  extends Schema.declare<Cause.IllegalArgumentError> {
  readonly Rebuild: IllegalArgumentError
}

/**
 * Schema for `Cause.IllegalArgumentError` values.
 *
 * **When to use**
 *
 * Use when a schema-defined error or value needs to carry an
 * `IllegalArgumentError`, for example as the reason of a service error.
 *
 * **Details**
 *
 * The default JSON serializer encodes an `IllegalArgumentError` as an object
 * with `_tag` and an optional `message`, and decodes that object back into an
 * `IllegalArgumentError`.
 *
 * **Example** (Encoding an IllegalArgumentError to JSON)
 *
 * ```ts
 * import { Cause, Schema } from "effect"
 * import { Schema as SchemaX } from "@evadev/effect-helpers"
 *
 * const codec = Schema.toCodecJson(SchemaX.IllegalArgumentError)
 *
 * Schema.encodeSync(codec)(new Cause.IllegalArgumentError("invalid"))
 * // => { _tag: "IllegalArgumentError", message: "invalid" }
 * ```
 *
 * @category schemas
 */
export const IllegalArgumentError: IllegalArgumentError = declareCauseError(
  'IllegalArgumentError',
  Cause.isIllegalArgumentError,
  message => new Cause.IllegalArgumentError(message),
) as IllegalArgumentError

/**
 * Type-level representation of {@link ExceededCapacityError}.
 *
 * @category models
 */
export interface ExceededCapacityError
  extends Schema.declare<Cause.ExceededCapacityError> {
  readonly Rebuild: ExceededCapacityError
}

/**
 * Schema for `Cause.ExceededCapacityError` values.
 *
 * **When to use**
 *
 * Use when a schema-defined error or value needs to carry an
 * `ExceededCapacityError`, for example as the reason of a service error.
 *
 * **Details**
 *
 * The default JSON serializer encodes an `ExceededCapacityError` as an object
 * with `_tag` and an optional `message`, and decodes that object back into an
 * `ExceededCapacityError`.
 *
 * **Example** (Encoding an ExceededCapacityError to JSON)
 *
 * ```ts
 * import { Cause, Schema } from "effect"
 * import { Schema as SchemaX } from "@evadev/effect-helpers"
 *
 * const codec = Schema.toCodecJson(SchemaX.ExceededCapacityError)
 *
 * Schema.encodeSync(codec)(new Cause.ExceededCapacityError("full"))
 * // => { _tag: "ExceededCapacityError", message: "full" }
 * ```
 *
 * @category schemas
 */
export const ExceededCapacityError: ExceededCapacityError = declareCauseError(
  'ExceededCapacityError',
  Cause.isExceededCapacityError,
  message => new Cause.ExceededCapacityError(message),
) as ExceededCapacityError

/**
 * Type-level representation of {@link UnknownError}.
 *
 * @category models
 */
export interface UnknownError extends Schema.declare<Cause.UnknownError> {
  readonly Rebuild: UnknownError
}

/**
 * Schema for `Cause.UnknownError` values.
 *
 * **When to use**
 *
 * Use when a schema-defined error or value needs to carry an `UnknownError`,
 * for example as the reason of a service error.
 *
 * **Details**
 *
 * The default JSON serializer encodes an `UnknownError` as an object with
 * `_tag`, an optional `message`, and an optional `cause`, and decodes that
 * object back into an `UnknownError`. The `cause` is encoded with
 * `Schema.Defect()`, so an `Error` cause decodes back as a plain `Error`
 * without its stack.
 *
 * **Example** (Encoding an UnknownError to JSON)
 *
 * ```ts
 * import { Cause, Schema } from "effect"
 * import { Schema as SchemaX } from "@evadev/effect-helpers"
 *
 * const codec = Schema.toCodecJson(SchemaX.UnknownError)
 *
 * Schema.encodeSync(codec)(new Cause.UnknownError("boom", "failed"))
 * // => { _tag: "UnknownError", message: "failed", cause: "boom" }
 * ```
 *
 * @category schemas
 */
export const UnknownError: UnknownError = Schema.declare(Cause.isUnknownError, {
  representation: {
    id: '@evadev/effect-helpers/UnknownError',
    payload: null,
  },
  toCode: () => ({
    runtime: `SchemaX.UnknownError`,
    Type: `Cause.UnknownError`,
    importDeclarations: [
      `import * as Cause from "effect/Cause"`,
      `import { Schema as SchemaX } from "@evadev/effect-helpers"`,
    ],
  }),
  expected: 'UnknownError',
  toCodecJson: () =>
    Schema.link<Cause.UnknownError>()(
      Schema.Struct({
        _tag: Schema.Literal('UnknownError'),
        message: Schema.optionalKey(Schema.String),
        cause: Schema.optionalKey(Schema.Defect()),
      }),
      SchemaTransformation.transform({
        decode: encoded =>
          new Cause.UnknownError(encoded.cause, encoded.message),
        encode: error => ({
          _tag: 'UnknownError' as const,
          ...(error.message === undefined ? {} : { message: error.message }),
          ...(error.cause === undefined ? {} : { cause: error.cause }),
        }),
      }),
    ),
}) as UnknownError
