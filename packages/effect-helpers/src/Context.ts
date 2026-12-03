/**
 * Additions to the `effect/Context` module.
 *
 * `Mixin` is ported from https://github.com/Effect-TS/effect/pull/8171.
 * `Named` follows the upstream `Context.Named` API.
 */
import * as Context from 'effect/Context'
import type * as S from 'effect/Schema'
import type * as Types from 'effect/Types'

interface MixinBase<Self, Shape = Self> extends Context.Service<Self, Shape> {
  readonly key: string
}

/**
 * Returns a subclass of the provided class that is a `Context` service key.
 *
 * **When to use**
 *
 * Use to turn an existing class into a `Context.Service` key while preserving
 * the original class constructor and instance members.
 *
 * **Details**
 *
 * Call `Context.Mixin<Self>("Key")(Base)` to create a service key from an
 * existing class. The returned class can be used with `Context.make`,
 * `Context.add`, and the Context getter functions. Constructor parameters and
 * instance members from the base class are preserved.
 *
 * **Gotchas**
 *
 * The string key is the runtime identity of the service. Reusing the same key
 * string for unrelated services makes them occupy the same slot in a `Context`.
 * Service methods such as `pipe` and `toJSON` are installed on the constructor
 * and shadow static members of the same name on the wrapped class.
 *
 * **Example** (Wrapping an existing class constructor)
 *
 * ```ts
 * import { Context } from "effect"
 * import { Context as ContextX } from "@evadev/effect-helpers"
 *
 * class Box {
 *   constructor(readonly value: number) {}
 * }
 *
 * class MyClass extends ContextX.Mixin<MyClass>("MyClass")(Box) {}
 *
 * const context = Context.make(MyClass, new MyClass(1))
 * Context.get(context, MyClass).value // => 1
 * ```
 *
 * @see {@link Context.Service} for creating service keys without wrapping a class
 *
 * @category services
 */
export const Mixin: {
  <Self>(
    id: string,
    options?:
      | {
          /** @internal */
          readonly fiberCached?: boolean | undefined
        }
      | undefined,
  ): {
    <TBase extends S.Top>(klass: TBase): TBase & MixinBase<Self, TBase['Type']>
    <TBase extends abstract new (...args: never) => object>(
      klass: TBase,
    ): TBase & MixinBase<Self>
  }
} = ((id: string, options?: { readonly fiberCached?: boolean }) =>
  (klass: abstract new () => object) => {
    // `effect` does not export its service prototype, but every key created
    // with `Context.Service` has it, and creating the key also registers
    // `fiberCached`.
    const Key = Context.Service(id, options)
    class Mixed extends klass {}
    Object.defineProperties(Mixed, {
      ...Object.getOwnPropertyDescriptors(Object.getPrototypeOf(Key)),
      key: { value: Key.key, writable: true, configurable: true },
    })
    return Mixed
  }) as never

/**
 * Identifier of a service key created by `Context.named`.
 *
 * **Details**
 *
 * `Named<Identifier, Name>` is a phantom type that records both the original
 * service identifier and the name literal, so different named variants of the same
 * service are tracked as separate requirements in Effect types.
 *
 * @see {@link Named} for creating named service keys
 *
 * @stability unstable
 * @category models
 * @since 4.0.0
 */
export interface Named<in out Identifier, in out Name extends string> {
  readonly '~effect/Context/Named': {
    readonly _Identifier: Types.Invariant<Identifier>
    readonly _Name: Types.Invariant<Name>
  }
}

/**
 * Service key created by `Context.named`.
 *
 * **Details**
 *
 * `NamedKey<Of, Name, Shape, Identifier>` is a `Key<Identifier, Shape>` whose
 * identifier is a subtype of `Named<Of, Name>`. Its `service` field is the
 * original key. `Identifier` defaults to `Named<Of, Name>`, the identifier of
 * function-style keys; class-style keys use the class type, which extends
 * `Named<Of, Name>`.
 *
 * @see {@link Named} for the identifier shared by all named keys
 * @see {@link Named} for creating named service keys
 *
 * @stability unstable
 * @category models
 * @since 4.0.0
 */
export type NamedKey<
  Of,
  Name extends string,
  Shape,
  Identifier extends Named<Of, Name> = Named<Of, Name>,
> = Context.Key<Identifier, Shape> & {
  readonly service: Context.Key<Of, Shape>
}

/**
 * Class-style service key produced by `Context.named<Self>()(service, name)`.
 *
 * **Details**
 *
 * Like `ServiceClass`, the class itself is the `Context` key. Its instance type
 * also extends `Named<Of, Name>`, so the opaque class identifier stays related
 * to the service it was derived from and to the variant name. The static
 * `service` field holds the original key.
 *
 * @see {@link Named} for creating named service keys
 *
 * @stability unstable
 * @category models
 * @since 4.0.0
 */
export interface NamedServiceClass<
  in out Self,
  in out Of,
  in out Name extends string,
  in out Identifier extends string,
  in out Shape,
> extends Context.Service<Self, Shape> {
  new (
    _: never,
  ): Context.ServiceClass.Shape<Identifier, Shape> & Named<Of, Name>
  readonly key: Identifier
  readonly service: Context.Key<Of, Shape>
}

/**
 * Creates a service key for a named variant of an existing service.
 *
 * **When to use**
 *
 * Use when a program needs several instances of the same service at once, such
 * as a primary and a replica database, and each instance should be a separate
 * requirement.
 *
 * **Details**
 *
 * Call `Named(service, name)` for a function-style key with the identifier
 * `Named<Identifier, Name>`, or use the two-stage form
 * `Named<Self>()(service, name)` for a class-style key whose identifier is the
 * opaque class type `Self`. Both forms keep the service shape of `service` and
 * use the runtime key `` `${service.key}#${name}` ``. The original key is
 * stored on the result as `service`, so callers can provide the named variant
 * without passing that key again.
 *
 * Services are looked up by their runtime key, so every key created for the
 * same service and name, in either form, refers to the same slot in a
 * `Context`. The returned key is always a required service, even when
 * `service` is a `Reference`. In both forms the identifier is a subtype of
 * `Named<Identifier, Name>`, so it records which service the key was derived
 * from.
 *
 * **Example** (Providing two named variants of the same service)
 *
 * ```ts
 * import { Context, Effect, Layer } from "effect"
 * import { Context as ContextX } from "@evadev/effect-helpers"
 *
 * class Database extends Context.Service<Database, {
 *   readonly url: string
 * }>()("Database") {}
 *
 * // Function-style key
 * const Primary = ContextX.Named(Database, "Primary")
 *
 * // Class-style key with an opaque identifier
 * class Replica extends ContextX.Named<Replica>()(Database, "Replica") {}
 *
 * const program = Effect.gen(function*() {
 *   const primary = yield* Primary
 *   const replica = yield* Replica
 *   return [primary.url, replica.url]
 * })
 *
 * const result = program.pipe(
 *   Effect.provide(Layer.mergeAll(
 *     Layer.succeed(Primary)({ url: "postgres://primary" }),
 *     Layer.succeed(Replica)({ url: "postgres://replica" })
 *   )),
 *   Effect.runSync
 * )
 * result // => ["postgres://primary", "postgres://replica"]
 * ```
 *
 * @see {@link Context.Service} for creating the base service key
 *
 * @stability unstable
 * @category services
 * @since 4.0.0
 */
export const Named: {
  <Self>(): <
    Origin extends Context.Key<any, any>,
    const ServiceKey extends string,
    const Name extends string,
  >(
    service: Origin & { readonly key: ServiceKey },
    name: Name,
  ) => NamedServiceClass<
    Self,
    Context.Service.Identifier<Origin>,
    Name,
    `${ServiceKey}#${Name}`,
    Context.Service.Shape<Origin>
  > & { readonly service: Origin }
  <const Origin extends Context.Key<any, any>, const Name extends string>(
    service: Origin,
    name: Name,
  ): Context.Service<
    Named<Context.Service.Identifier<Origin>, Name>,
    Context.Service.Shape<Origin>
  > & { readonly service: Origin }
} = function named(...args: ReadonlyArray<unknown>) {
  if (args.length === 0) {
    return (service: Context.Key<unknown, unknown>, name: string) => {
      const key = (Context.Service as any)()(`${service.key}#${name}`)
      key.service = service
      return key
    }
  }
  const service = args[0] as Context.Key<unknown, unknown>
  const key = Context.Service(`${service.key}#${args[1]}`) as unknown as {
    service: Context.Key<unknown, unknown>
  }
  key.service = service
  return key
} as never
