import * as EArray from 'effect/Array'
import { flow, pipe } from 'effect/Function'
import * as Iterable from 'effect/Iterable'
import * as Option from 'effect/Option'
import * as Predicate from 'effect/Predicate'
import * as Result from 'effect/Result'

// Stage 1 happens once, when the class factory wraps its freshly created class.
// Stage 2 happens on every relevant static-method lookup through the Proxy.
// Stage 3 happens at the `super(...)` call of the first instantiation of each subclass.
export function wrapBaseClassSoSubclassesReceiveBoundStatics<
  BaseClassType extends AnyClassConstructor,
>(RealBaseClass: BaseClassType): BaseClassType {
  // ---------------------------------------------------------------------------
  // Stage 1: Collect the property keys of every static method worth binding.
  //
  // This walks the real class and its ancestors (excluding Function.prototype,
  // whose members such as `call` and `apply` must never be treated this way).
  // Only plain data properties holding a function qualify: accessors, static
  // fields, `prototype`, `name`, and `length` are all left alone.
  // ---------------------------------------------------------------------------
  const propertyKeysOfStaticMethodsToBind = new Set<PropertyKey>(
    Iterable.filterMap(
      iterableOverOwnKeysOfClassesInPrototypeChain(RealBaseClass),
      ([
        classInPrototypeChain,
        currentPropertyKey,
        currentPropertyDescriptor = Object.getOwnPropertyDescriptor(
          classInPrototypeChain,
          currentPropertyKey,
        ),
      ]) =>
        currentPropertyKey !== 'prototype' &&
        typeof currentPropertyDescriptor?.value === 'function'
          ? Result.succeed(currentPropertyKey)
          : Result.failVoid,
    ),
  )

  // ---------------------------------------------------------------------------
  // Stage 2 (setup): Given a property key, find the original unbound function
  // it refers to somewhere on the real class's prototype chain.
  //
  // Returning `undefined` for accessors means user-defined getters keep their
  // normal receiver-aware behaviour instead of being rebound.
  // ---------------------------------------------------------------------------
  const findOriginalStaticMethodFunction = (propertyKeyToFind: PropertyKey) =>
    pipe(
      prototypeChainExceptFunctionOf(RealBaseClass),
      Iterable.map(classToInspect =>
        Object.getOwnPropertyDescriptor(classToInspect, propertyKeyToFind),
      ),
      Iterable.findFirst(Predicate.isNotUndefined),
      Option.filterMap(propertyDescriptorOnClassToInspect =>
        typeof propertyDescriptorOnClassToInspect.value === 'function'
          ? Result.succeed(propertyDescriptorOnClassToInspect.value)
          : Result.failVoid,
      ),
      Option.getOrUndefined,
    )

  // ---------------------------------------------------------------------------
  // Stage 2 (setup): Cache one bound function per receiver class and property,
  // so repeated accesses return the identical function (`Sub.method ===
  // Sub.method` stays true) and frozen subclasses still work.
  //
  // Receivers are typed as plain `object` because classes, subclasses, and
  // other possible receivers are all objects at a WeakMap boundary.
  // ---------------------------------------------------------------------------
  const boundStaticMethodCacheByReceiver: WeakMap<
    object,
    Map<PropertyKey, BoundStaticMethodFunction>
  > = new WeakMap()

  const getOrCreateBoundStaticMethod = (
    receiverClassToBindTo: object,
    propertyKeyToBind: PropertyKey,
    originalStaticMethodFunction: BoundStaticMethodFunction,
  ): BoundStaticMethodFunction => {
    let boundMethodsForReceiverClass:
      | Map<PropertyKey, BoundStaticMethodFunction>
      | undefined = boundStaticMethodCacheByReceiver.get(receiverClassToBindTo)

    if (boundMethodsForReceiverClass === undefined) {
      boundMethodsForReceiverClass = new Map<
        PropertyKey,
        BoundStaticMethodFunction
      >()
      boundStaticMethodCacheByReceiver.set(
        receiverClassToBindTo,
        boundMethodsForReceiverClass,
      )
    }

    const alreadyBoundStaticMethod: BoundStaticMethodFunction | undefined =
      boundMethodsForReceiverClass.get(propertyKeyToBind)

    if (alreadyBoundStaticMethod !== undefined) return alreadyBoundStaticMethod

    const newlyBoundStaticMethod: BoundStaticMethodFunction =
      originalStaticMethodFunction.bind(
        receiverClassToBindTo,
      ) as BoundStaticMethodFunction

    boundMethodsForReceiverClass.set(propertyKeyToBind, newlyBoundStaticMethod)

    return newlyBoundStaticMethod
  }

  // ---------------------------------------------------------------------------
  // Stage 3 (setup): Remember which subclasses have been prepared, so the
  // first-instantiation work below runs at most once per subclass.
  // ---------------------------------------------------------------------------
  const subclassesWhoseStaticsWereAlreadyPrepared: WeakSet<object> =
    new WeakSet<object>()

  // ---------------------------------------------------------------------------
  // Stage 3: Prepare a subclass at its first instantiation.
  //
  // This only pre-warms the cache above — intentionally no own property is
  // defined on the subclass, so a grandchild subclass still resolves its
  // statics through the Proxy with itself as the receiver.
  // ---------------------------------------------------------------------------
  const prepareBoundStaticsForSubclass = (
    subclassBeingInstantiated: object,
  ): void => {
    if (
      subclassesWhoseStaticsWereAlreadyPrepared.has(subclassBeingInstantiated)
    )
      return
    subclassesWhoseStaticsWereAlreadyPrepared.add(subclassBeingInstantiated)

    for (const propertyKeyToPrepare of propertyKeysOfStaticMethodsToBind) {
      const originalStaticMethodFunction:
        | BoundStaticMethodFunction
        | undefined = findOriginalStaticMethodFunction(propertyKeyToPrepare)

      if (originalStaticMethodFunction !== undefined)
        getOrCreateBoundStaticMethod(
          subclassBeingInstantiated,
          propertyKeyToPrepare,
          originalStaticMethodFunction,
        )
    }
  }

  // ---------------------------------------------------------------------------
  // Stage 2: Intercept static access through the exported Proxy.
  //
  // When code reads `SomeSubclass.someStaticMethod`, the engine walks from
  // the subclass up to this Proxy and lands here with `receiver` set to that
  // subclass — exactly the class this manual line used to bind to:
  //
  //     this.someStaticMethod = this.someStaticMethod.bind(this)
  //
  // Access through the exported base class itself binds to the real class,
  // which keeps private static members working.
  //
  // The Proxy is declared with the caller's own class type, so subclasses
  // still see exactly the static surface TypeScript expects from the factory.
  // ---------------------------------------------------------------------------
  let baseClassProxyWithBoundStatics: BaseClassType
  baseClassProxyWithBoundStatics = new Proxy(RealBaseClass, {
    get(targetClass, propertyKey, receiver) {
      const originalStaticMethodFunction:
        | BoundStaticMethodFunction
        | false
        | undefined =
        propertyKeysOfStaticMethodsToBind.has(propertyKey) &&
        findOriginalStaticMethodFunction(propertyKey)

      if (typeof originalStaticMethodFunction !== 'object')
        return Reflect.get(targetClass, propertyKey, receiver)

      const receiverClassToBindTo: object =
        receiver === baseClassProxyWithBoundStatics || receiver === targetClass
          ? targetClass
          : receiver

      return getOrCreateBoundStaticMethod(
        receiverClassToBindTo,
        propertyKey,
        originalStaticMethodFunction,
      )
    },

    // -------------------------------------------------------------------------
    // Stage 3: Intercept the `super(...)` call made while instantiating.
    //
    // `subclassBeingConstructed` is the subclass being created, and this trap
    // runs before the real base constructor body — so its statics are already
    // cache-warm by the time any base-class constructor code can touch them.
    // -------------------------------------------------------------------------
    construct(targetClass, argumentList, subclassBeingConstructed) {
      if (
        subclassBeingConstructed !== baseClassProxyWithBoundStatics &&
        subclassBeingConstructed !== targetClass
      )
        prepareBoundStaticsForSubclass(subclassBeingConstructed)
      return Reflect.construct(
        targetClass,
        argumentList,
        subclassBeingConstructed,
      )
    },
  })

  return baseClassProxyWithBoundStatics
}

type AnyClassConstructor = abstract new (
  ...argumentListForConstructor: Array<any>
) => any
type BoundStaticMethodFunction = (
  ...argumentListForStaticMethod: Array<any>
) => any

const iterableOverOwnKeysOfClassesInPrototypeChain = flow(
  prototypeChainExceptFunctionOf,
  Iterable.flatMap(klass =>
    pipe(
      Reflect.ownKeys(klass),
      EArray.map(key => [klass, key] as const),
    ),
  ),
)

function* prototypeChainExceptFunctionOf(base: any) {
  let classInPrototypeChain: AnyClassConstructor | null = base
  while (
    classInPrototypeChain !== null &&
    classInPrototypeChain !== Function.prototype
  ) {
    yield classInPrototypeChain
    classInPrototypeChain = Object.getPrototypeOf(classInPrototypeChain)
  }
}
