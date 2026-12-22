import { describe, it } from '@effect/vitest'
import {
  assertFalse,
  assertTrue,
  strictEqual,
  throws,
} from '@effect/vitest/utils'
import * as Schema from 'effect/Schema'

import { wrapBaseClassSoSubclassesReceiveBoundStatics } from './wrapBaseClassSoSubclassesReceiveBoundStatics.ts'

type AnyClassConstructorForTest = abstract new (
  ...argumentList: Array<any>
) => any

describe('wrapBaseClassSoSubclassesReceiveBoundStatics', () => {
  // Every test builds a fresh hierarchy so that wrap-time snapshots,
  // bound-function caches, and subclass preparation flags never leak
  // between tests.
  const makeWrappedBaseClass = () => {
    class GrandParentClass {
      static grandParentMethod() {
        return this
      }
      static shadowedByStaticField: any = function () {
        return 'grand-parent-version'
      }
      static get shadowedByGetter(): any {
        return 'grand-parent-version'
      }
    }

    class RealBaseClass extends GrandParentClass {
      baseInstanceField = 'base-instance-field'

      static baseMethod(cause: string): any {
        return { self: this, cause }
      }
      static arrowStaticField = () => 'arrow-static-field-result'
      static stringField = 'string-field-value'
      static override shadowedByStaticField = 'field-shadows-grand-parent'
      static override get shadowedByGetter() {
        return `getter-of-${this.name}`
      }
      static get getterReturningBoundToReceiver() {
        const receiverClass = this
        return function () {
          return receiverClass
        }
      }
      static get getterReturningPlainFunction() {
        return function (this: unknown) {
          return this
        }
      }
      static [Symbol.for('wrapBaseClassSoSubclassesReceiveBoundStatics.test')]
      () {
        return this
      }

      static #secretStaticValue = 'secret-static-value'
      static revealSecret() {
        return this.#secretStaticValue
      }

      #privateInstanceValue = 'private-instance-value'
      revealPrivateInstanceValue() {
        return this.#privateInstanceValue
      }
    }

    const WrappedBaseClass = wrapBaseClassSoSubclassesReceiveBoundStatics(
      RealBaseClass,
    )
    return { GrandParentClass, RealBaseClass, WrappedBaseClass }
  }

  it('binds extracted static methods to the subclass', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    strictEqual(Subclass.baseMethod('cause-value').self, Subclass)
    strictEqual(Subclass.baseMethod('cause-value').cause, 'cause-value')

    const extractedBaseMethod = Subclass.baseMethod
    strictEqual(extractedBaseMethod('extracted-cause').self, Subclass)
    strictEqual(extractedBaseMethod('extracted-cause').cause, 'extracted-cause')
  })

  it('returns the identical bound function per receiver class', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    strictEqual(Subclass.baseMethod, Subclass.baseMethod)
    assertFalse(Subclass.baseMethod === WrappedBaseClass.baseMethod)
  })

  it('binds accesses through the wrapped base itself to the real class', () => {
    const { RealBaseClass, WrappedBaseClass } = makeWrappedBaseClass()

    const extractedBaseMethod = WrappedBaseClass.baseMethod
    strictEqual(extractedBaseMethod('direct-cause').self, RealBaseClass)
    assertFalse(extractedBaseMethod('direct-cause').self === WrappedBaseClass)
    strictEqual(WrappedBaseClass.revealSecret(), 'secret-static-value')
    strictEqual(extractedBaseMethod('direct-cause').cause, 'direct-cause')
  })

  it('keeps private static access through a subclass as broken as plain inheritance', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    throws(
      () => Subclass.revealSecret(),
      error => {
        assertTrue(error instanceof TypeError)
      },
    )
  })

  it('binds statics inherited from a grandparent class', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    const extractedGrandParentMethod = Subclass.grandParentMethod
    strictEqual(extractedGrandParentMethod(), Subclass)
  })

  it('leaves statics shadowed by a field or a getter alone', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    strictEqual(Subclass.shadowedByStaticField, 'field-shadows-grand-parent')
    strictEqual(Subclass.shadowedByGetter, 'getter-of-Subclass')
    strictEqual(Subclass.stringField, 'string-field-value')
  })

  it('does not bind Function.prototype members', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    strictEqual(Subclass.call, Function.prototype.call)
    strictEqual(Subclass.apply, Function.prototype.apply)
    strictEqual(Subclass.bind, Function.prototype.bind)
    strictEqual(Subclass.constructor, Function)
  })

  it('binds function-valued static fields and symbol-keyed methods', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}
    const subclassAsAny = Subclass as any
    const symbolMethodKey = Symbol.for(
      'wrapBaseClassSoSubclassesReceiveBoundStatics.test',
    )

    strictEqual(Subclass.arrowStaticField(), 'arrow-static-field-result')
    strictEqual(Subclass.arrowStaticField, Subclass.arrowStaticField)

    const extractedSymbolMethod = subclassAsAny[symbolMethodKey]
    strictEqual(extractedSymbolMethod(), Subclass)
  })

  it('keeps user-defined getters receiver-aware instead of binding their results', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    const extractedGetterBoundMethod = Subclass.getterReturningBoundToReceiver
    strictEqual(extractedGetterBoundMethod(), Subclass)

    const extractedPlainFunction = Subclass.getterReturningPlainFunction
    strictEqual(extractedPlainFunction(), undefined)
  })

  it('defines no own property on subclasses, across access and instantiation', () => {
    const { RealBaseClass, WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    Subclass.baseMethod('access-cause')
    assertFalse(Object.hasOwn(Subclass, 'baseMethod'))

    new Subclass()
    assertFalse(Object.hasOwn(Subclass, 'baseMethod'))

    strictEqual(Object.getPrototypeOf(Subclass), WrappedBaseClass)
    strictEqual(
      Object.getPrototypeOf(Subclass.prototype),
      WrappedBaseClass.prototype,
    )
    strictEqual(WrappedBaseClass.prototype, RealBaseClass.prototype)
  })

  it('preserves instance fields, private fields, and the prototype chain', () => {
    const { GrandParentClass, RealBaseClass, WrappedBaseClass } =
      makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    const subclassInstance = new Subclass()
    strictEqual(subclassInstance.baseInstanceField, 'base-instance-field')
    strictEqual(
      subclassInstance.revealPrivateInstanceValue(),
      'private-instance-value',
    )
    assertTrue(subclassInstance instanceof Subclass)
    assertTrue(subclassInstance instanceof WrappedBaseClass)
    assertTrue(subclassInstance instanceof RealBaseClass)
    assertTrue(subclassInstance instanceof GrandParentClass)

    const directInstance = new WrappedBaseClass()
    assertTrue(directInstance instanceof WrappedBaseClass)
    strictEqual(
      directInstance.revealPrivateInstanceValue(),
      'private-instance-value',
    )
    strictEqual(directInstance.constructor, RealBaseClass)
    strictEqual(Object.getPrototypeOf(directInstance), RealBaseClass.prototype)
  })

  it('binds statics extracted during the base constructor to the subclass', () => {
    let selfSeenByBaseConstructor: unknown

    class ConstructingRealBaseClass {
      static baseMethod(cause: string): any {
        return { self: this, cause }
      }
      constructor() {
        const extractedBaseMethod = (this.constructor as any).baseMethod
        selfSeenByBaseConstructor = extractedBaseMethod('during-constructor').self
      }
    }

    const WrappedConstructingBaseClass =
      wrapBaseClassSoSubclassesReceiveBoundStatics(ConstructingRealBaseClass)
    class ConstructingSubclass extends WrappedConstructingBaseClass {}

    new ConstructingSubclass()
    strictEqual(selfSeenByBaseConstructor, ConstructingSubclass)
  })

  it('binds grandchildren to themselves even after the parent was accessed and instantiated', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class MiddleSubclass extends WrappedBaseClass {}
    class GrandchildSubclass extends MiddleSubclass {}

    const extractedMiddleMethod = MiddleSubclass.baseMethod
    strictEqual(extractedMiddleMethod('middle').self, MiddleSubclass)

    const extractedGrandchildMethod = GrandchildSubclass.baseMethod
    strictEqual(extractedGrandchildMethod('grandchild').self, GrandchildSubclass)

    new MiddleSubclass()
    const extractedGrandchildMethodAfterMiddleInstantiation =
      GrandchildSubclass.baseMethod
    strictEqual(
      extractedGrandchildMethodAfterMiddleInstantiation('grandchild').self,
      GrandchildSubclass,
    )

    new GrandchildSubclass()
    const extractedGrandchildMethodAfterOwnInstantiation =
      GrandchildSubclass.baseMethod
    strictEqual(
      extractedGrandchildMethodAfterOwnInstantiation('grandchild').self,
      GrandchildSubclass,
    )

    const extractedMiddleMethodAgain = MiddleSubclass.baseMethod
    strictEqual(extractedMiddleMethodAgain('middle').self, MiddleSubclass)
  })

  it('does not clobber a subclass override at instantiation', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class OverridingSubclass extends WrappedBaseClass {
      static override baseMethod(): any {
        return (this as any)?.name ?? 'no-this'
      }
    }

    new OverridingSubclass()
    strictEqual(OverridingSubclass.baseMethod(), 'OverridingSubclass')

    const extractedOverride = OverridingSubclass.baseMethod
    strictEqual(extractedOverride(), 'no-this')
  })

  it('binds statics extracted in static blocks and static field initializers', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    let selfCapturedInStaticBlock: unknown
    let selfCapturedInStaticFieldInitializer: unknown

    class EarlyAccessSubclass extends WrappedBaseClass {
      static selfCapturedByStaticFieldInitializer = (() => {
        const extractedBaseMethod = this.baseMethod('from-static-field')
        selfCapturedInStaticFieldInitializer = extractedBaseMethod.self
        return extractedBaseMethod.self
      })()
      static {
        const extractedBaseMethod = this.baseMethod('from-static-block')
        selfCapturedInStaticBlock = extractedBaseMethod.self
      }
    }

    strictEqual(selfCapturedInStaticBlock, EarlyAccessSubclass)
    strictEqual(selfCapturedInStaticFieldInitializer, EarlyAccessSubclass)
  })

  it('binds statics reached through super in subclass methods', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class SuperCallingSubclass extends WrappedBaseClass {
      static viaSuperMethod(): any {
        return super.baseMethod('via-super')
      }
    }

    strictEqual(
      SuperCallingSubclass.viaSuperMethod().self,
      SuperCallingSubclass,
    )
  })

  it('still serves bound statics for frozen subclasses', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class FrozenSubclass extends WrappedBaseClass {}
    Object.freeze(FrozenSubclass)

    const extractedBaseMethod = FrozenSubclass.baseMethod
    strictEqual(extractedBaseMethod('frozen-cause').self, FrozenSubclass)
    strictEqual(FrozenSubclass.baseMethod, FrozenSubclass.baseMethod)
    assertTrue(new FrozenSubclass() instanceof FrozenSubclass)
  })

  it('binds Reflect.get lookups to arbitrary receivers', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    const plainReceiver = { receiverMarker: 'plain' }
    const boundToPlainReceiver = Reflect.get(Subclass, 'baseMethod', plainReceiver) as any
    strictEqual(boundToPlainReceiver('plain-cause').self, plainReceiver)

    const objectCreatedFromSubclass = Object.create(Subclass)
    const boundToCreatedObject = Reflect.get(
      objectCreatedFromSubclass,
      'baseMethod',
      objectCreatedFromSubclass,
    ) as any
    strictEqual(
      boundToCreatedObject('created-cause').self,
      objectCreatedFromSubclass,
    )

    throws(
      () => Reflect.get(Subclass, 'baseMethod', 42),
      error => {
        assertTrue(error instanceof TypeError)
      },
    )
    throws(
      () => Reflect.get(Subclass, 'baseMethod', null),
      error => {
        assertTrue(error instanceof TypeError)
      },
    )
  })

  it('takes the snapshot of bindable statics at wrap time (late additions stay unbound)', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}
    const wrappedBaseAsAny = WrappedBaseClass as any

    wrappedBaseAsAny.lateAddedMethod = function (this: any) {
      return (this as any)?.name ?? 'no-this'
    }

    strictEqual((Subclass as any).lateAddedMethod(), 'Subclass')
    const extractedLateAddedMethod = (Subclass as any).lateAddedMethod
    strictEqual(extractedLateAddedMethod(), 'no-this')
  })

  it('does not bind a field that only becomes a function after wrapping', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    strictEqual(Subclass.stringField, 'string-field-value')
    ;(WrappedBaseClass as any).stringField = function (this: any) {
      return (this as any)?.name ?? 'no-this'
    }

    strictEqual((Subclass as any).stringField(), 'Subclass')
    const extractedStringField = (Subclass as any).stringField
    strictEqual(extractedStringField(), 'no-this')
  })

  it('does not bind an accessor that is replaced by a data property after wrapping', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    Object.defineProperty(WrappedBaseClass, 'getterReturningPlainFunction', {
      value: function (this: any) {
        return (this as any)?.name ?? 'no-this'
      },
      writable: true,
      configurable: true,
    })

    const extractedReplacedAccessor = (Subclass as any).getterReturningPlainFunction
    strictEqual(extractedReplacedAccessor(), 'no-this')
  })

  it('binds a method replaced after wrapping to the subclass', () => {
    const { WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    ;(WrappedBaseClass as any).baseMethod = function (this: any, cause: string) {
      return { self: this, cause: `replaced-${cause}` }
    }

    const extractedReplacement = Subclass.baseMethod
    strictEqual(extractedReplacement('cause').self, Subclass)
    strictEqual(extractedReplacement('cause').cause, 'replaced-cause')
  })

  it('sees a grandparent method deleted from the grandparent as undefined', () => {
    const { GrandParentClass, WrappedBaseClass } = makeWrappedBaseClass()
    class Subclass extends WrappedBaseClass {}

    delete (GrandParentClass as any).grandParentMethod
    strictEqual((Subclass as any).grandParentMethod, undefined)
  })

  it('never binds a function-valued prototype of a plain-function base', () => {
    function PlainFunctionBase() {}
    const functionValuedPrototype = function functionValuedPrototype() {}
    ;(PlainFunctionBase as any).prototype = functionValuedPrototype

    const WrappedPlainFunctionBase =
      wrapBaseClassSoSubclassesReceiveBoundStatics(PlainFunctionBase as any)
    strictEqual(
      (WrappedPlainFunctionBase as any).prototype,
      functionValuedPrototype,
    )

    class PlainFunctionSubclass extends WrappedPlainFunctionBase {}
    strictEqual(
      Object.getPrototypeOf(PlainFunctionSubclass.prototype),
      functionValuedPrototype,
    )

    const plainFunctionInstance = new PlainFunctionSubclass()
    assertTrue(plainFunctionInstance instanceof PlainFunctionBase)
    assertTrue(plainFunctionInstance instanceof WrappedPlainFunctionBase)
    assertTrue(plainFunctionInstance instanceof PlainFunctionSubclass)
  })

  it('tolerates own keys whose descriptor lookup returns undefined', () => {
    class GhostDescriptorRealBaseClass {
      static realMethod() {
        return this
      }
    }

    // A Proxy base whose ownKeys report a key that has no descriptor:
    // Stage 1 must simply leave that key out instead of blowing up.
    const ghostDescriptorBaseClass = new Proxy(GhostDescriptorRealBaseClass, {
      ownKeys(targetClass) {
        return [...Reflect.ownKeys(targetClass), 'ghostMethod']
      },
      getOwnPropertyDescriptor(targetClass, propertyKey) {
        if (propertyKey === 'ghostMethod') return undefined
        return Reflect.getOwnPropertyDescriptor(targetClass, propertyKey)
      },
    })

    const WrappedGhostDescriptorBaseClass =
      wrapBaseClassSoSubclassesReceiveBoundStatics(
        ghostDescriptorBaseClass as any,
      )
    class GhostDescriptorSubclass extends WrappedGhostDescriptorBaseClass {}

    const extractedRealMethod = (GhostDescriptorSubclass as any).realMethod
    strictEqual(extractedRealMethod(), GhostDescriptorSubclass)
    strictEqual((GhostDescriptorSubclass as any).ghostMethod, undefined)
  })

  it('stops the prototype-chain walk at a null prototype', () => {
    class NullPrototypeRealBaseClass {
      static nullChainMethod() {
        return this
      }
    }
    Object.setPrototypeOf(NullPrototypeRealBaseClass, null)

    const WrappedNullPrototypeBaseClass =
      wrapBaseClassSoSubclassesReceiveBoundStatics(NullPrototypeRealBaseClass)
    class NullPrototypeSubclass extends WrappedNullPrototypeBaseClass {}

    const extractedNullChainMethod = NullPrototypeSubclass.nullChainMethod
    strictEqual(extractedNullChainMethod(), NullPrototypeSubclass)
    assertTrue(new NullPrototypeSubclass() instanceof WrappedNullPrototypeBaseClass)
  })

  // ---------------------------------------------------------------------------
  // White-box Stage 3 contract: bound-function creation (`bind` calls) and
  // descriptor probes are the observable footprints of first-instantiation
  // preparation, which would otherwise be invisible because the get trap
  // binds lazily to exactly the same cached functions.
  // ---------------------------------------------------------------------------
  it('creates each bound function once, pre-warmed at first instantiation', () => {
    const makeCountingOriginalFunction = () => {
      let bindCallCount = 0
      const originalFunction = function (this: unknown) {
        return this
      }
      const functionPrototypeBind = Function.prototype.bind
      ;(originalFunction as any).bind = function (
        this: any,
        ...bindArguments: Array<any>
      ) {
        bindCallCount += 1
        return functionPrototypeBind.apply(this, bindArguments as [any, ...Array<any>])
      }
      return {
        originalFunction,
        getBindCallCount: () => bindCallCount,
      }
    }

    const firstCountingOriginal = makeCountingOriginalFunction()
    const secondCountingOriginal = makeCountingOriginalFunction()

    class BindCountingRealBaseClass {}
    ;(BindCountingRealBaseClass as any).firstStaticMethod =
      firstCountingOriginal.originalFunction
    ;(BindCountingRealBaseClass as any).secondStaticMethod =
      secondCountingOriginal.originalFunction

    const WrappedBindCountingBaseClass =
      wrapBaseClassSoSubclassesReceiveBoundStatics(BindCountingRealBaseClass)
    class BindCountingSubclass extends WrappedBindCountingBaseClass {}

    strictEqual(firstCountingOriginal.getBindCallCount(), 0)
    strictEqual(secondCountingOriginal.getBindCallCount(), 0)

    const extractedFirstStaticMethod = (BindCountingSubclass as any).firstStaticMethod
    strictEqual(extractedFirstStaticMethod(), BindCountingSubclass)
    strictEqual(firstCountingOriginal.getBindCallCount(), 1)

    strictEqual((BindCountingSubclass as any).firstStaticMethod, extractedFirstStaticMethod)
    strictEqual(firstCountingOriginal.getBindCallCount(), 1)

    new BindCountingSubclass()
    strictEqual(firstCountingOriginal.getBindCallCount(), 1)
    strictEqual(secondCountingOriginal.getBindCallCount(), 1)

    const extractedSecondStaticMethod = (BindCountingSubclass as any).secondStaticMethod
    strictEqual(extractedSecondStaticMethod(), BindCountingSubclass)
    strictEqual(secondCountingOriginal.getBindCallCount(), 1)

    new BindCountingSubclass()
    strictEqual(firstCountingOriginal.getBindCallCount(), 1)
    strictEqual(secondCountingOriginal.getBindCallCount(), 1)

    // Instantiating the wrapped base itself must not pre-warm anything.
    const directCountingOriginal = makeCountingOriginalFunction()
    class DirectCountingRealBaseClass {}
    ;(DirectCountingRealBaseClass as any).onlyStaticMethod =
      directCountingOriginal.originalFunction
    const WrappedDirectCountingBaseClass =
      wrapBaseClassSoSubclassesReceiveBoundStatics(DirectCountingRealBaseClass)

    new WrappedDirectCountingBaseClass()
    strictEqual(directCountingOriginal.getBindCallCount(), 0)

    // Explicitly constructing with the real class as newTarget must not
    // prepare it either: only genuine subclasses are prepared.
    Reflect.construct(
      WrappedDirectCountingBaseClass,
      [],
      DirectCountingRealBaseClass,
    )
    strictEqual(directCountingOriginal.getBindCallCount(), 0)
  })

  it('prepares each subclass exactly once', () => {
    class DescriptorCountingRealBaseClass {
      static firstStaticMethod() {
        return this
      }
      static secondStaticMethod() {
        return this
      }
    }

    let descriptorLookupCount = 0
    const descriptorCountingBaseClass = new Proxy(DescriptorCountingRealBaseClass, {
      getOwnPropertyDescriptor(targetClass, propertyKey) {
        descriptorLookupCount += 1
        return Reflect.getOwnPropertyDescriptor(targetClass, propertyKey)
      },
    })

    const WrappedDescriptorCountingBaseClass =
      wrapBaseClassSoSubclassesReceiveBoundStatics(
        descriptorCountingBaseClass as any,
      )
    class DescriptorCountingSubclass extends WrappedDescriptorCountingBaseClass {}

    descriptorLookupCount = 0
    new DescriptorCountingSubclass()
    const descriptorLookupCountAfterFirstInstantiation = descriptorLookupCount
    assertTrue(descriptorLookupCountAfterFirstInstantiation > 0)

    new DescriptorCountingSubclass()
    strictEqual(descriptorLookupCount, descriptorLookupCountAfterFirstInstantiation)
  })

  // ---------------------------------------------------------------------------
  // Property-based tests (via @effect/vitest `it.prop` + Effect Schema /
  // Arbitrary — no fast-check involved in Effect 4.x).
  // ---------------------------------------------------------------------------
  const generatedDepthSchema = Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: 6 }),
  )

  it.prop(
    'binds extracted statics to every level of a generated subclass chain',
    [Schema.String, generatedDepthSchema, Schema.Boolean],
    ([generatedCause, generatedDepth, instantiateIntermediatesFirst]) => {
      const { WrappedBaseClass } = makeWrappedBaseClass()

      const classesInGeneratedChain: Array<AnyClassConstructorForTest> = []
      let currentClassInGeneratedChain: AnyClassConstructorForTest =
        WrappedBaseClass

      let generatedLevelIndex = 0
      while (generatedLevelIndex < generatedDepth) {
        class NextLevelSubclass extends currentClassInGeneratedChain {}
        currentClassInGeneratedChain = NextLevelSubclass
        classesInGeneratedChain.push(currentClassInGeneratedChain)
        generatedLevelIndex += 1
      }

      const assertEveryLevelBindsToItself = () => {
        let chainIndex = 0
        while (chainIndex < classesInGeneratedChain.length) {
          const classAtChainIndex = classesInGeneratedChain[chainIndex]!
          const extractedBaseMethod = (classAtChainIndex as any).baseMethod
          strictEqual(extractedBaseMethod(generatedCause).self, classAtChainIndex)
          strictEqual(extractedBaseMethod(generatedCause).cause, generatedCause)
          chainIndex += 1
        }
      }

      assertEveryLevelBindsToItself()

      if (instantiateIntermediatesFirst) {
        let chainIndexToInstantiate = 0
        while (chainIndexToInstantiate < classesInGeneratedChain.length - 1) {
          new (classesInGeneratedChain[chainIndexToInstantiate] as any)()
          chainIndexToInstantiate += 1
        }
        assertEveryLevelBindsToItself()
      }

      const deepestGeneratedClass =
        classesInGeneratedChain[classesInGeneratedChain.length - 1]!
      new (deepestGeneratedClass as any)()
      assertEveryLevelBindsToItself()
    },
    { arbitrary: { runs: 20, seed: 'wrap-base-class-generated-depth' } },
  )

  it.prop(
    'binds Reflect.get lookups to generated receivers',
    [Schema.Literals(['subclass', 'plain-object', 'object-created-from-subclass'])],
    ([generatedReceiverKind]) => {
      const { WrappedBaseClass } = makeWrappedBaseClass()
      class ReceiverSubclass extends WrappedBaseClass {}

      let receiverForLookup: unknown
      let expectedBoundReceiver: unknown
      if (generatedReceiverKind === 'subclass') {
        receiverForLookup = ReceiverSubclass
        expectedBoundReceiver = ReceiverSubclass
      } else if (generatedReceiverKind === 'plain-object') {
        receiverForLookup = { generatedReceiverMarker: 'plain-object' }
        expectedBoundReceiver = receiverForLookup
      } else {
        receiverForLookup = Object.create(ReceiverSubclass)
        expectedBoundReceiver = receiverForLookup
      }

      const extractedBaseMethod = Reflect.get(
        ReceiverSubclass,
        'baseMethod',
        receiverForLookup,
      ) as any
      strictEqual(extractedBaseMethod('generated-cause').self, expectedBoundReceiver)
      strictEqual(extractedBaseMethod('generated-cause').cause, 'generated-cause')
    },
    { arbitrary: { runs: 12, seed: 'wrap-base-class-generated-receivers' } },
  )
})
