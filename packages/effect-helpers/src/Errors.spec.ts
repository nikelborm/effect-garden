import { describe, it } from '@effect/vitest'
import {
  assertFalse,
  assertTrue,
  deepStrictEqual,
  strictEqual,
  throws,
} from '@effect/vitest/utils'
import * as Schema from 'effect/Schema'

import { formatErrorChain, TaggedMessageError } from './Errors.ts'

class TestError extends TaggedMessageError<
  TestError,
  { readonly brand: unique symbol }
>()('TestError') {}

class OtherError extends TaggedMessageError<
  OtherError,
  { readonly brand: unique symbol }
>()('OtherError') {}

const makeErrorChain = (...messages: Array<string>): Error => {
  let current: Error | undefined
  for (const message of messages.toReversed()) {
    const error =
      current === undefined
        ? new Error(message)
        : new Error(message, { cause: current })
    current = error
  }
  if (current === undefined) throw new Error('makeErrorChain needs a message')
  return current
}

describe('TaggedMessageError', () => {
  describe('fromMessage', () => {
    it('interpolates values in order into the message', () => {
      const error = TestError.fromMessage`user ${'ada'} failed ${3} times: ${false}`

      strictEqual(error.message, 'user ada failed 3 times: false')
      strictEqual(error._tag, 'TestError')
      strictEqual(error.cause, undefined)
      assertTrue(error instanceof TestError)
      assertTrue(error instanceof Error)
      assertFalse(error instanceof OtherError)
    })

    it('stringifies values with String(...)', () => {
      const error = TestError.fromMessage`sym=${Symbol('s')} null=${null} undef=${undefined} big=${10n} obj=${{ toString: () => 'custom' }}`

      strictEqual(
        error.message,
        'sym=Symbol(s) null=null undef=undefined big=10 obj=custom',
      )
    })

    it('keeps empty chunks and empty-string values', () => {
      strictEqual(TestError.fromMessage`x${''}y`.message, 'xy')
      strictEqual(TestError.fromMessage`${'a'}${'b'}`.message, 'ab')
      strictEqual(TestError.fromMessage`static`.message, 'static')
      strictEqual(TestError.fromMessage``.message, '')
    })

    it('ignores chunks beyond the values and values beyond the chunks', () => {
      const fromMessageAsAny = TestError.fromMessage as any

      strictEqual(fromMessageAsAny(['a', 'b', 'c'], 'X').message, 'aXbc')
      strictEqual(fromMessageAsAny(['a', 'b'], 'X', 'Y', 'Z').message, 'aXbY')
      strictEqual(fromMessageAsAny(['a', 'b', 'c']).message, 'abc')
    })

    it('binds an extracted fromMessage to its subclass', () => {
      const extractedFromMessage = TestError.fromMessage
      const error = extractedFromMessage`extracted ${1}`

      assertTrue(error instanceof TestError)
      assertFalse(error instanceof OtherError)
      strictEqual(error.message, 'extracted 1')
      strictEqual(TestError.fromMessage, TestError.fromMessage)
    })

    it('tags each subclass with its own tag', () => {
      const error = OtherError.fromMessage`other message`

      strictEqual(error._tag, 'OtherError')
      strictEqual(error.message, 'other message')
      assertTrue(error instanceof OtherError)
      assertFalse(error instanceof TestError)
    })
  })

  describe('passthroughCause', () => {
    it('keeps the cause by identity and interpolates the message', () => {
      const innerCause = new TypeError('inner cause')
      const makeWithCause = TestError.passthroughCause`failed ${'op'} (${42}) ${Symbol('p')}`
      const error = makeWithCause(innerCause)

      strictEqual(error.message, 'failed op (42) Symbol(p)')
      strictEqual(error.cause, innerCause)
      strictEqual(error._tag, 'TestError')
      assertTrue(error instanceof TestError)
    })

    it('returns a reusable function producing distinct instances', () => {
      const firstCause = new Error('first')
      const secondCause = new Error('second')
      const makeWithCause = TestError.passthroughCause`wrapped`
      const firstError = makeWithCause(firstCause)
      const secondError = makeWithCause(secondCause)

      assertFalse(firstError === secondError)
      strictEqual(firstError.message, 'wrapped')
      strictEqual(secondError.message, 'wrapped')
      strictEqual(firstError.cause, firstCause)
      strictEqual(secondError.cause, secondCause)
    })

    it('binds an extracted passthroughCause to its subclass', () => {
      const innerCause = new Error('inner cause')
      const extractedPassthroughCause = OtherError.passthroughCause
      const error = extractedPassthroughCause`extracted wrapping`(innerCause)

      assertTrue(error instanceof OtherError)
      assertFalse(error instanceof TestError)
      strictEqual(error.message, 'extracted wrapping')
      strictEqual(error.cause, innerCause)
    })
  })

  describe('fromUnknownCause', () => {
    it('takes the message and identity of an Error cause', () => {
      const innerCause = new TypeError('typed inner: with colon')
      const error = TestError.fromUnknownCause(innerCause)

      strictEqual(error.message, 'typed inner: with colon')
      strictEqual(error.cause, innerCause)
      strictEqual(error._tag, 'TestError')
      assertTrue(error instanceof TestError)
    })

    it('keeps an empty Error message instead of falling back', () => {
      const innerCause = new Error('')
      const error = TestError.fromUnknownCause(innerCause)

      strictEqual(error.message, '')
      strictEqual(error.cause, innerCause)
    })

    it('wraps non-Error causes in a new Error with String(cause) as its message', () => {
      const nonErrorCauses: Array<readonly [unknown, string]> = [
        ['boom', 'boom'],
        ['', ''],
        [42, '42'],
        [0, '0'],
        [false, 'false'],
        [null, 'null'],
        [undefined, 'undefined'],
        [10n, '10'],
        [Symbol('s'), 'Symbol(s)'],
        [{ message: 'lookalike' }, '[object Object]'],
        [['a', 'b'], 'a,b'],
        [{ toString: () => 'custom-boom' }, 'custom-boom'],
      ]

      for (const [cause, expectedCauseMessage] of nonErrorCauses) {
        const error = TestError.fromUnknownCause(cause)

        strictEqual(error.message, 'Unknown err')
        strictEqual(error._tag, 'TestError')
        assertTrue(error.cause instanceof Error)
        assertFalse(error.cause === cause)
        strictEqual(error.cause?.message, expectedCauseMessage)
      }
    })

    it('binds an extracted fromUnknownCause to its subclass', () => {
      const innerCause = new Error('inner cause')
      const extractedFromUnknownCause = OtherError.fromUnknownCause
      const error = extractedFromUnknownCause(innerCause)

      assertTrue(error instanceof OtherError)
      assertFalse(error instanceof TestError)
      strictEqual(error.message, 'inner cause')
      strictEqual(error.cause, innerCause)
    })
  })

  describe('schema shape', () => {
    it('builds instances with make, with and without a cause', () => {
      const innerCause = new Error('inner cause')
      const withoutCause = TestError.make({ message: 'plain' })
      const withCause = TestError.make({
        message: 'wrapped',
        cause: innerCause,
      })

      strictEqual(withoutCause._tag, 'TestError')
      strictEqual(withoutCause.message, 'plain')
      strictEqual(withoutCause.cause, undefined)
      strictEqual(withCause.message, 'wrapped')
      strictEqual(withCause.cause, innerCause)
    })

    it('decodes instances with and without a cause', () => {
      const innerCause = new Error('inner cause')
      const withoutCause = Schema.decodeUnknownSync(TestError)({
        _tag: 'TestError',
        message: 'plain',
      })
      const withCause = Schema.decodeUnknownSync(TestError)({
        _tag: 'TestError',
        message: 'wrapped',
        cause: innerCause,
      })

      assertTrue(withoutCause instanceof TestError)
      strictEqual(withoutCause.message, 'plain')
      strictEqual(withoutCause.cause, undefined)
      assertTrue(withCause instanceof TestError)
      strictEqual(withCause.message, 'wrapped')
      strictEqual(withCause.cause, innerCause)
    })

    it('encodes instances to their tag and fields', () => {
      const innerCause = new Error('inner cause')

      deepStrictEqual(
        Schema.encodeSync(TestError)(TestError.make({ message: 'plain' })),
        { _tag: 'TestError', message: 'plain' },
      )
      const encodedWithCause = Schema.encodeSync(TestError)(
        TestError.make({ message: 'wrapped', cause: innerCause }),
      )
      strictEqual(encodedWithCause._tag, 'TestError')
      strictEqual(encodedWithCause.message, 'wrapped')
      strictEqual(encodedWithCause.cause, innerCause)
    })

    it('rejects decodings with a missing or mistyped message, a non-Error cause, or a wrong tag', () => {
      const decodeTestError = (input: unknown) =>
        Schema.decodeUnknownSync(TestError)(input)
      const isError = (error: unknown) => {
        assertTrue(error instanceof Error)
        return undefined
      }

      throws(() => decodeTestError({ _tag: 'TestError' }), isError)
      throws(() => decodeTestError({ _tag: 'TestError', message: 42 }), isError)
      throws(
        () =>
          decodeTestError({
            _tag: 'TestError',
            message: 'wrapped',
            cause: 'not-an-error',
          }),
        isError,
      )
      throws(
        () => decodeTestError({ _tag: 'OtherError', message: 'plain' }),
        isError,
      )
    })
  })
})

describe('formatErrorChain', () => {
  it('returns the message of a single error', () => {
    strictEqual(formatErrorChain(new Error('outer')), 'outer')
    strictEqual(formatErrorChain(new TypeError('typed')), 'typed')
  })

  it('joins a cause chain with ": "', () => {
    strictEqual(
      formatErrorChain(makeErrorChain('outer', 'inner', 'innermost')),
      'outer: inner: innermost',
    )
  })

  it('stops at a non-Error cause', () => {
    for (const nonErrorCause of ['raw', 42, null, undefined, {}, ['a']]) {
      const error = new Error('outer', { cause: nonErrorCause })
      strictEqual(formatErrorChain(error), 'outer')
    }
  })

  it('drops only consecutive duplicate messages', () => {
    strictEqual(
      formatErrorChain(
        makeErrorChain('same', 'same', 'other', 'other', 'same'),
      ),
      'same: other: same',
    )
    strictEqual(
      formatErrorChain(makeErrorChain('a', 'b', 'a', 'b')),
      'a: b: a: b',
    )
  })

  it('keeps empty messages', () => {
    strictEqual(formatErrorChain(makeErrorChain('', 'x')), ': x')
    strictEqual(formatErrorChain(makeErrorChain('x', '')), 'x: ')
    strictEqual(formatErrorChain(makeErrorChain('', '')), '')
    strictEqual(formatErrorChain(new Error('')), '')
  })

  it('terminates on a self-caused error', () => {
    const selfCaused: Error & { cause?: unknown } = new Error('selfy')
    selfCaused.cause = selfCaused

    strictEqual(formatErrorChain(selfCaused), 'selfy')
  })

  it('terminates when a later error causes itself', () => {
    const selfCaused: Error & { cause?: unknown } = new Error('inner')
    selfCaused.cause = selfCaused
    const outer = new Error('outer', { cause: selfCaused })

    strictEqual(formatErrorChain(outer), 'outer: inner')
  })

  it('formats TaggedMessageError chains', () => {
    const innermost = new Error('innermost')
    const middle = TestError.make({ message: 'middle', cause: innermost })
    const outer = OtherError.make({ message: 'outer', cause: middle })

    strictEqual(formatErrorChain(outer), 'outer: middle: innermost')
  })

  it('stringifies non-Error inputs', () => {
    const nonErrorInputs: Array<readonly [unknown, string]> = [
      ['boom', 'boom'],
      ['', ''],
      [42, '42'],
      [0, '0'],
      [false, 'false'],
      [null, 'null'],
      [undefined, 'undefined'],
      [Symbol('s'), 'Symbol(s)'],
      [{}, '[object Object]'],
      [{ toString: () => 'custom-string' }, 'custom-string'],
      [['a', 'b'], 'a,b'],
    ]

    for (const [input, expected] of nonErrorInputs)
      strictEqual(formatErrorChain(input), expected)
  })
})
