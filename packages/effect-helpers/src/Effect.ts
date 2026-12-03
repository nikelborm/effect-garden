/**
 * Additions to the `effect/Effect` module.
 *
 * `replaceServiceWithNamed` follows the behavior of upstream `Effect.provideNamed`.
 */
import type * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as EFunction from 'effect/Function'

import type { Named } from './Context.ts'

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
 * `replaceServiceWithNamed(namedKey)` reads the original service from `namedKey.service`
 * and the implementation stored under `namedKey`. It provides that
 * implementation as the original service. The original requirement is removed
 * and the identifier of `namedKey` is added. The wrapped effect receives the
 * same value, not a copy, so for `Scope` its finalizers are added to the named
 * scope.
 *
 * Both function-style and class-style named keys are accepted. A plain key,
 * including a `Reference`, has no `service` field and is rejected.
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
 *     EffectX.replaceServiceWithNamed(MyScope),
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
export const replaceServiceWithNamed: {
  <I, S, J extends Named<I, any>>(
    named: Context.Key<J, S> & {
      readonly service: Context.Key<I, S>
    },
  ): <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, Exclude<R, I> | J>
  <A, E, R, I, S, J extends Named<I, any>>(
    self: Effect.Effect<A, E, R>,
    named: Context.Key<J, S> & {
      readonly service: Context.Key<I, S>
    },
  ): Effect.Effect<A, E, Exclude<R, I> | J>
} = EFunction.dual(
  2,
  <A, E, R, I, S, J>(
    self: Effect.Effect<A, E, R>,
    named: Context.Key<J, S> & { readonly service: Context.Key<I, S> },
  ): Effect.Effect<A, E, Exclude<R, I> | J> =>
    Effect.provideServiceEffect(self, named.service, named),
)
