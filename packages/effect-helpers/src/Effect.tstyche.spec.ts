import { describe, expect, it } from 'tstyche'

import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'

import * as ContextX from './Context.ts'
import * as EffectX from './Effect.ts'

describe('replaceServiceWithNamed', () => {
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
    expect(EffectX.replaceServiceWithNamed(readUrl, Primary)).type.toBeAssignableTo<
      Effect.Effect<string, never, ContextX.Named<Database, 'Primary'>>
    >()
    expect(readUrl.pipe(EffectX.replaceServiceWithNamed(Replica))).type.toBeAssignableTo<
      Effect.Effect<string, never, Replica>
    >()
  })

  it('leaves the original requirement when the named key is for another service', () => {
    expect(EffectX.replaceServiceWithNamed(readUrl, CachePrimary)).type.toBeAssignableTo<
      Effect.Effect<string, never, Database | ContextX.Named<Cache, 'Primary'>>
    >()
  })

  it('rejects a reference because it has no service field', () => {
    expect(EffectX.replaceServiceWithNamed).type.not.toBeCallableWith(readUrl, Logger)
    expect(EffectX.replaceServiceWithNamed).type.not.toBeCallableWith(Logger)
  })
})
