import { describe, it } from '@effect/vitest'
import { assertTrue, deepStrictEqual, strictEqual } from '@effect/vitest/utils'
import * as Cause from 'effect/Cause'
import * as Schema from 'effect/Schema'
import * as SchemaRepresentation from 'effect/SchemaRepresentation'

import * as SchemaX from './Schema.ts'
import * as SchemaRepresentationX from './SchemaRepresentation.ts'

const assertReviver = <E extends { readonly message?: string | undefined }>(
  id: string,
  schema: Schema.Codec<E>,
  reviver: SchemaRepresentation.AnyReviver,
  value: E,
) => {
  const document = SchemaRepresentation.toRepresentation(schema.ast)
  const representation = document.representation

  strictEqual(representation._tag, 'Declaration')
  if (representation._tag !== 'Declaration') return
  deepStrictEqual(representation.representation, { id, payload: null })
  deepStrictEqual(representation.typeParameters, [])

  const restored = Schema.make<Schema.Codec<E>>(
    SchemaRepresentation.fromRepresentation(document, {
      revivers: [reviver],
    }).ast,
  )
  strictEqual(Schema.decodeUnknownSync(restored)(value), value)
}

describe('Cause error declaration revivers', () => {
  it('revives TimeoutError', () => {
    assertReviver(
      '@evadev/effect-helpers/TimeoutError',
      SchemaX.TimeoutError,
      SchemaRepresentationX.TimeoutErrorReviver,
      new Cause.TimeoutError('late'),
    )
  })

  it('revives NoSuchElementError', () => {
    assertReviver(
      '@evadev/effect-helpers/NoSuchElementError',
      SchemaX.NoSuchElementError,
      SchemaRepresentationX.NoSuchElementErrorReviver,
      new Cause.NoSuchElementError('empty'),
    )
  })

  it('revives IllegalArgumentError', () => {
    assertReviver(
      '@evadev/effect-helpers/IllegalArgumentError',
      SchemaX.IllegalArgumentError,
      SchemaRepresentationX.IllegalArgumentErrorReviver,
      new Cause.IllegalArgumentError('invalid'),
    )
  })

  it('revives ExceededCapacityError', () => {
    assertReviver(
      '@evadev/effect-helpers/ExceededCapacityError',
      SchemaX.ExceededCapacityError,
      SchemaRepresentationX.ExceededCapacityErrorReviver,
      new Cause.ExceededCapacityError('full'),
    )
  })

  it('revives UnknownError', () => {
    const error = new Cause.UnknownError('boom', 'failed')
    assertReviver(
      '@evadev/effect-helpers/UnknownError',
      SchemaX.UnknownError,
      SchemaRepresentationX.UnknownErrorReviver,
      error,
    )
    assertTrue(Cause.isUnknownError(error))
  })
})
