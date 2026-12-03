/**
 * Additions to the `effect/Effect` module.
 *
 * `provideNamed` follows the upstream `Effect.provideNamed` API.
 */
import type * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as EFunction from 'effect/Function'

import type { Named } from './Context.ts'

// `never` satisfies every constraint, so keys with a `never` identifier, such
// as `Context.Reference`, would otherwise pass the `Named` check.
type ProvideNamedNotNever<J> = [J] extends [never]
  ? {
      readonly '~effect/Effect/provideNamed': 'the named key identifier must not be never'
    }
  : unknown

/**
 * Moves a service requirement to a named variant of the same service.
 *
 * **When to use**
 *
 * Use when an existing effect requires a service, such as `Scope`, and that
 * requirement should be satisfied by a named key created with {@link Named}.
 *
 * **Details**
 *
 * `provideNamed(service, namedKey)` reads the implementation stored under
 * `namedKey` and provides it to the wrapped effect as `service`. The
 * requirement `service` is removed and the identifier of `namedKey` is added.
 * The wrapped effect receives the same value, not a copy, so for `Scope` its
 * finalizers are added to the named scope.
 *
 * Both function-style and class-style named keys are accepted. The key must be
 * derived from `service`: a named key of another service is rejected at
 * compile time, even when the service shapes match.
 *
 * **Example** (Registering finalizers in a named scope)
 *
 * ```ts
 * import { Context, Effect, Exit, Scope } from "effect"
 * import { Context as ContextX, Effect as EffectX } from "@evadev/effect-helpers"
 *
 * class MyScope extends ContextX.Named<MyScope>()(Scope.Scope, "MyScope") {}
 *
 * const output: Array<string> = []
 *
 * const resource = Effect.acquireRelease(
 *   Effect.sync(() => output.push("acquire")),
 *   () => Effect.sync(() => output.push("release"))
 * )
 *
 * const program = Effect.gen(function*() {
 *   const scope = yield* Scope.make()
 *   yield* resource.pipe(
 *     EffectX.provideNamed(Scope.Scope, MyScope),
 *     Effect.provideService(MyScope, scope)
 *   )
 *   output.push("used")
 *   yield* Scope.close(scope, Exit.void)
 * })
 *
 * Effect.runSync(program)
 * output // => ["acquire", "used", "release"]
 * ```
 *
 * @see {@link Named} for creating named service keys
 * @see {@link Effect.provideServiceEffect} for providing a service from another effect
 *
 * @stability unstable
 * @category providing services
 * @since 4.0.0
 */
export const provideNamed: {
  <I, S, J extends Named<I, any>>(
    service: Context.Key<I, S>,
    named: Context.Key<J, S> & ProvideNamedNotNever<J>,
  ): <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, I> | J>
  <A, E, R, I, S, J extends Named<I, any>>(
    self: Effect.Effect<A, E, R>,
    service: Context.Key<I, S>,
    named: Context.Key<J, S> & ProvideNamedNotNever<J>,
  ): Effect.Effect<A, E, Exclude<R, I> | J>
} = EFunction.dual(
  3,
  <A, E, R, I, S, J>(
    self: Effect.Effect<A, E, R>,
    service: Context.Key<I, S>,
    named: Context.Key<J, S>,
  ): Effect.Effect<A, E, Exclude<R, I> | J> =>
    Effect.provideServiceEffect(self, service, named),
)
