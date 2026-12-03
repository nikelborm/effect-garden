import { describe, it } from '@effect/vitest'
import {
  assertTrue,
  deepStrictEqual,
  strictEqual,
  throws,
} from '@effect/vitest/utils'
import * as Cause from 'effect/Cause'
import * as Schema from 'effect/Schema'

import * as SchemaX from './Schema.ts'

const assertMessageError = <
  E extends { readonly _tag: string; readonly message?: string | undefined },
>(
  name: E['_tag'],
  schema: Schema.Codec<E>,
  isError: (u: unknown) => u is E,
  make: (message?: string) => E,
  other: unknown,
) => {
  describe(name, () => {
    const codec = Schema.toCodecJson(schema)

    it('accepts the error and rejects a different one', () => {
      const error = make('a')
      strictEqual(Schema.decodeUnknownSync(schema)(error), error)
      throws(
        () => Schema.decodeUnknownSync(schema)(other),
        thrown => {
          assertTrue(String(thrown).includes(`Expected ${name}`))
        },
      )
      throws(
        () => Schema.encodeUnknownSync(schema)(null),
        thrown => {
          assertTrue(String(thrown).includes(`Expected ${name}`))
        },
      )
    })

    it('encodes to a tagged object and decodes it back', () => {
      deepStrictEqual(Schema.encodeSync(codec)(make('a')), {
        _tag: name,
        message: 'a',
      })
      deepStrictEqual(Schema.encodeSync(codec)(make()), { _tag: name })

      const withMessage = Schema.decodeUnknownSync(codec)({
        _tag: name,
        message: 'a',
      })
      assertTrue(isError(withMessage))
      strictEqual(withMessage.message, 'a')
      strictEqual(withMessage._tag, name)

      const withoutMessage = Schema.decodeUnknownSync(codec)({ _tag: name })
      assertTrue(isError(withoutMessage))
      strictEqual(withoutMessage.message, undefined)
    })
  })
}

assertMessageError(
  'TimeoutError',
  SchemaX.TimeoutError,
  Cause.isTimeoutError,
  message => new Cause.TimeoutError(message),
  new Cause.NoSuchElementError('a'),
)

assertMessageError(
  'NoSuchElementError',
  SchemaX.NoSuchElementError,
  Cause.isNoSuchElementError,
  message => new Cause.NoSuchElementError(message),
  new Cause.TimeoutError('a'),
)

assertMessageError(
  'IllegalArgumentError',
  SchemaX.IllegalArgumentError,
  Cause.isIllegalArgumentError,
  message => new Cause.IllegalArgumentError(message),
  new Cause.TimeoutError('a'),
)

assertMessageError(
  'ExceededCapacityError',
  SchemaX.ExceededCapacityError,
  Cause.isExceededCapacityError,
  message => new Cause.ExceededCapacityError(message),
  new Cause.TimeoutError('a'),
)

describe('UnknownError', () => {
  const schema = SchemaX.UnknownError
  const codec = Schema.toCodecJson(schema)

  it('accepts an UnknownError and rejects a different error', () => {
    const error = new Cause.UnknownError('b', 'a')
    strictEqual(Schema.decodeUnknownSync(schema)(error), error)
    throws(
      () => Schema.decodeUnknownSync(schema)(new Cause.TimeoutError('a')),
      thrown => {
        assertTrue(String(thrown).includes('Expected UnknownError'))
      },
    )
  })

  it('encodes message and cause, omitting absent fields', () => {
    deepStrictEqual(
      Schema.encodeSync(codec)(new Cause.UnknownError(new Error('b'), 'a')),
      {
        _tag: 'UnknownError',
        message: 'a',
        cause: { name: 'Error', message: 'b' },
      },
    )
    deepStrictEqual(Schema.encodeSync(codec)(new Cause.UnknownError('b')), {
      _tag: 'UnknownError',
      cause: 'b',
    })
    deepStrictEqual(
      Schema.encodeSync(codec)(new Cause.UnknownError(undefined, 'a')),
      {
        _tag: 'UnknownError',
        message: 'a',
      },
    )
    deepStrictEqual(
      Schema.encodeSync(codec)(new Cause.UnknownError(undefined)),
      {
        _tag: 'UnknownError',
      },
    )
  })

  it('decodes a tagged object back into an UnknownError', () => {
    const fromError = Schema.decodeSync(codec)({
      _tag: 'UnknownError',
      message: 'a',
      cause: { name: 'Error', message: 'b' },
    })
    assertTrue(Cause.isUnknownError(fromError))
    strictEqual(fromError.message, 'a')
    assertTrue(fromError.cause instanceof Error)
    strictEqual(fromError.cause.message, 'b')

    const fromString = Schema.decodeSync(codec)({
      _tag: 'UnknownError',
      cause: 'b',
    })
    assertTrue(Cause.isUnknownError(fromString))
    strictEqual(fromString.cause, 'b')
    strictEqual(fromString.message, undefined)

    const messageOnly = Schema.decodeSync(codec)({
      _tag: 'UnknownError',
      message: 'a',
    })
    assertTrue(Cause.isUnknownError(messageOnly))
    strictEqual(messageOnly.message, 'a')
    strictEqual(messageOnly.cause, undefined)

    const empty = Schema.decodeSync(codec)({ _tag: 'UnknownError' })
    assertTrue(Cause.isUnknownError(empty))
    strictEqual(empty.message, undefined)
    strictEqual(empty.cause, undefined)
  })
})
