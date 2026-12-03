import { describe, it } from '@effect/vitest'
import { deepStrictEqual } from '@effect/vitest/utils'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Scope from 'effect/Scope'

import * as ContextX from './Context.ts'
import * as EffectX from './Effect.ts'

describe('provideNamed', () => {
  class Database extends Context.Service<Database, { readonly url: string }>()(
    'ProvideNamedTest/Database',
  ) {}

  const Primary = ContextX.Named(Database, 'Primary')
  class Replica extends ContextX.Named<Replica>()(Database, 'Replica') {}

  it.effect('satisfies the original service with the named key', () =>
    Effect.gen(function* () {
      const read = Database.pipe(Effect.map(database => database.url))
      const fromPrimary = yield* EffectX.provideNamed(read, Database, Primary)
      const fromReplica = yield* read.pipe(
        EffectX.provideNamed(Database, Replica),
      )
      deepStrictEqual(
        [fromPrimary, fromReplica],
        ['postgres://primary', 'postgres://replica'],
      )
    }).pipe(
      Effect.provideService(Primary, { url: 'postgres://primary' }),
      Effect.provideService(Replica, { url: 'postgres://replica' }),
    ),
  )

  it.effect('registers finalizers on the named scope', () =>
    Effect.gen(function* () {
      class MyScope extends ContextX.Named<MyScope>()(Scope.Scope, 'MyScope') {}

      const output: Array<string> = []
      const resource = Effect.acquireRelease(
        Effect.sync(() => {
          output.push('acquire')
        }),
        () =>
          Effect.sync(() => {
            output.push('release')
          }),
      )
      const scope = yield* Scope.make()
      yield* resource.pipe(
        EffectX.provideNamed(Scope.Scope, MyScope),
        Effect.provideService(MyScope, scope),
      )
      output.push('used')
      yield* Scope.close(scope, Exit.void)
      deepStrictEqual(output, ['acquire', 'used', 'release'])
    }),
  )
})
