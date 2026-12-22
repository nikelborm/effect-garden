/**
 * Additions to the `effect/Effect` module.
 *
 * `replaceServiceWithNamed` follows the behavior of upstream `Effect.provideNamed`.
 */
import type * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as EFunction from 'effect/Function'
import type { unassigned } from 'effect/Types'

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

type EffectError<Eff> = [Eff] extends [never]
  ? never
  : [Eff] extends [Effect.Effect<any, infer E, any>]
    ? E
    : never

type EffectContext<Eff> = [Eff] extends [never]
  ? never
  : [Eff] extends [Effect.Effect<any, any, infer R>]
    ? R
    : never

type Method<Name extends string> = {
  <Eff extends Effect.Effect<any, any, any>, AEff, Args extends Array<any>>(
    body: (
      this: unassigned,
      ...args: Args
    ) => Generator<Eff, AEff, never> | (Eff & Effect.Effect<AEff, any, any>),
  ): Record<
    Name,
    (...args: Args) => Effect.Effect<AEff, EffectError<Eff>, EffectContext<Eff>>
  >
  <
    Self,
    Eff extends Effect.Effect<any, any, any>,
    AEff,
    Args extends Array<any>,
  >(
    body: (
      this: Self,
      ...args: Args
    ) => Generator<Eff, AEff, never> | (Eff & Effect.Effect<AEff, any, any>),
  ): Record<
    Name,
    (
      this: Self,
      ...args: Args
    ) => Effect.Effect<AEff, EffectError<Eff>, EffectContext<Eff>>
  >
  <
    Self,
    Eff extends Effect.Effect<any, any, any>,
    AEff,
    Args extends Array<any>,
  >(
    options: { readonly self: Self },
    body: (
      this: Self,
      ...args: Args
    ) => Generator<Eff, AEff, never> | (Eff & Effect.Effect<AEff, any, any>),
  ): Record<
    Name,
    (...args: Args) => Effect.Effect<AEff, EffectError<Eff>, EffectContext<Eff>>
  >
  <Eff extends Effect.Effect<any, any, any>, AEff, Args extends Array<any>, A>(
    body: (
      this: unassigned,
      ...args: Args
    ) => Generator<Eff, AEff, never> | (Eff & Effect.Effect<AEff, any, any>),
    a: (
      _: Effect.Effect<AEff, EffectError<Eff>, EffectContext<Eff>>,
      ...args: Args
    ) => A,
  ): Record<Name, (...args: Args) => A>
  <
    Self,
    Eff extends Effect.Effect<any, any, any>,
    AEff,
    Args extends Array<any>,
    A,
  >(
    body: (
      this: Self,
      ...args: Args
    ) => Generator<Eff, AEff, never> | (Eff & Effect.Effect<AEff, any, any>),
    a: (
      _: Effect.Effect<AEff, EffectError<Eff>, EffectContext<Eff>>,
      ...args: Args
    ) => A,
  ): Record<Name, (this: Self, ...args: Args) => A>
  <
    Self,
    Eff extends Effect.Effect<any, any, any>,
    AEff,
    Args extends Array<any>,
    A,
  >(
    options: { readonly self: Self },
    body: (
      this: Self,
      ...args: Args
    ) => Generator<Eff, AEff, never> | (Eff & Effect.Effect<AEff, any, any>),
    a: (
      _: Effect.Effect<AEff, EffectError<Eff>, EffectContext<Eff>>,
      ...args: Args
    ) => A,
  ): Record<Name, (...args: Args) => A>
}

/**
 * Binds `Effect.fn` to one module: the tagged template fixes the span-name
 * prefix (`Module.name`), and each built function is returned as
 * `{ [name]: fn }`, so destructuring ties the variable name to the span
 * name. Supports the no-transform and one-transform forms of
 * `Effect.fn.Traced` (e.g. `Effect.scoped`, `Effect.catch(...)`), including
 * the `this: Self` body form and the `{ self }` options form. The builder
 * is a plain `function` forwarding its `this` and `arguments` to
 * `Effect.fn`, so both reach the built function exactly as upstream
 * forwards them to the body.
 *
 * **Example**
 *
 * ```ts
 * import { fn } from "@evadev/effect-helpers/Effect.ts"
 *
 * const method = fn`Hash`
 * const { sha256Hex } = method('sha256Hex')(function* (text: string) {
 *   return yield* Effect.succeed(text.length)
 * })
 * ```
 *
 * @stability unstable
 * @category tracing
 * @since 4.0.0
 */
export const fn: {
  <Module extends string>(
    strings: TemplateStringsArray & ReadonlyArray<Module>,
  ): <Name extends string>(name: Name & string) => Method<Name>
} = (strings: TemplateStringsArray) => {
  const moduleName = strings.join('')
  return <Name extends string>(name: Name & string): Method<Name> => {
    const builder = Effect.fn(`${moduleName}.${name}`) as (
      ...args: ReadonlyArray<never>
    ) => unknown
    return function (this: unknown) {
      // biome-ignore lint/complexity/noArguments: forward every builder argument (options/body/pipeables) untouched, with this, exactly as Effect.fn's own builders do
      return { [name]: Reflect.apply(builder, this, arguments) }
    } as unknown as Method<Name>
  }
}
