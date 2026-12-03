import { describe, expect, it } from 'tstyche'

import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'

import * as ContextX from './Context.ts'
import * as EffectX from './Effect.ts'

describe('provideNamed', () => {
  class Database extends Context.Service<Database, { readonly url: string }>()(
    'Database',
  ) {}
  class Cache extends Context.Service<Cache, { readonly url: string }>()(
    'Cache',
  ) {}

  const Primary = ContextX.Named(Database, 'Primary')
  class Replica extends ContextX.Named<Replica>()(Database, 'Replica') {}
  const CachePrimary = ContextX.Named(Cache, 'Primary')
  const Logger = Context.Reference<{ readonly url: string }>('Logger', {
    defaultValue: () => ({ url: 'memory://' }),
  })

  const readUrl = Effect.gen(function* () {
    return (yield* Database).url
  })

  it('replaces the service requirement with the named key', () => {
    expect(
      EffectX.provideNamed(readUrl, Database, Primary),
    ).type.toBeAssignableTo<
      Effect.Effect<string, never, ContextX.Named<Database, 'Primary'>>
    >()
    expect(
      readUrl.pipe(EffectX.provideNamed(Database, Replica)),
    ).type.toBeAssignableTo<Effect.Effect<string, never, Replica>>()
  })

  it('rejects a named key derived from another service', () => {
    expect(EffectX.provideNamed).type.not.toBeCallableWith(
      readUrl,
      Database,
      CachePrimary,
    )
    expect(EffectX.provideNamed).type.not.toBeCallableWith(
      Database,
      CachePrimary,
    )
  })

  it('rejects a reference, whose identifier is never', () => {
    expect(EffectX.provideNamed).type.not.toBeCallableWith(
      readUrl,
      Database,
      Logger,
    )
  })
})
