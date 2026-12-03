/**
 * Revivers for the `Cause` error schemas.
 *
 * Ported from https://github.com/Effect-TS/effect/pull/10897.
 *
 * Pass these to `SchemaRepresentation.fromRepresentation` when a document
 * contains one of those declarations. Effect does not install them implicitly.
 */
import * as Schema from 'effect/Schema'
import * as SchemaRepresentation from 'effect/SchemaRepresentation'

import * as SchemaX from './Schema.ts'

const makeFixedDeclarationReviver = (
  id: string,
  schema: Schema.Top,
): SchemaRepresentation.DeclarationReviver<null> =>
  SchemaRepresentation.makeReviverDeclaration(
    id,
    Schema.Null,
    ({ annotations }) =>
      annotations === undefined ? schema : schema.annotate(annotations),
  )

/**
 * Reviver for persisted {@link SchemaX.TimeoutError} declarations.
 *
 * @see {@link SchemaX.TimeoutError} for the corresponding schema
 *
 * @category schemas
 */
export const TimeoutErrorReviver: SchemaRepresentation.DeclarationReviver<null> =
  makeFixedDeclarationReviver(
    '@evadev/effect-helpers/TimeoutError',
    SchemaX.TimeoutError,
  )

/**
 * Reviver for persisted {@link SchemaX.NoSuchElementError} declarations.
 *
 * @see {@link SchemaX.NoSuchElementError} for the corresponding schema
 *
 * @category schemas
 */
export const NoSuchElementErrorReviver: SchemaRepresentation.DeclarationReviver<null> =
  makeFixedDeclarationReviver(
    '@evadev/effect-helpers/NoSuchElementError',
    SchemaX.NoSuchElementError,
  )

/**
 * Reviver for persisted {@link SchemaX.IllegalArgumentError} declarations.
 *
 * @see {@link SchemaX.IllegalArgumentError} for the corresponding schema
 *
 * @category schemas
 */
export const IllegalArgumentErrorReviver: SchemaRepresentation.DeclarationReviver<null> =
  makeFixedDeclarationReviver(
    '@evadev/effect-helpers/IllegalArgumentError',
    SchemaX.IllegalArgumentError,
  )

/**
 * Reviver for persisted {@link SchemaX.ExceededCapacityError} declarations.
 *
 * @see {@link SchemaX.ExceededCapacityError} for the corresponding schema
 *
 * @category schemas
 */
export const ExceededCapacityErrorReviver: SchemaRepresentation.DeclarationReviver<null> =
  makeFixedDeclarationReviver(
    '@evadev/effect-helpers/ExceededCapacityError',
    SchemaX.ExceededCapacityError,
  )

/**
 * Reviver for persisted {@link SchemaX.UnknownError} declarations.
 *
 * @see {@link SchemaX.UnknownError} for the corresponding schema
 *
 * @category schemas
 */
export const UnknownErrorReviver: SchemaRepresentation.DeclarationReviver<null> =
  makeFixedDeclarationReviver(
    '@evadev/effect-helpers/UnknownError',
    SchemaX.UnknownError,
  )
