import { describe, expect, it } from 'tstyche'

import type * as Cause from 'effect/Cause'

import type * as SchemaX from './Schema.ts'

describe('Cause error schemas', () => {
  it('preserves the Cause error as the schema type', () => {
    expect<SchemaX.TimeoutError['Type']>().type.toBe<Cause.TimeoutError>()
    expect<
      SchemaX.NoSuchElementError['Type']
    >().type.toBe<Cause.NoSuchElementError>()
    expect<
      SchemaX.IllegalArgumentError['Type']
    >().type.toBe<Cause.IllegalArgumentError>()
    expect<
      SchemaX.ExceededCapacityError['Type']
    >().type.toBe<Cause.ExceededCapacityError>()
    expect<SchemaX.UnknownError['Type']>().type.toBe<Cause.UnknownError>()
  })
})
