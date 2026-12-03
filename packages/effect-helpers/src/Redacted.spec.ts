import { describe, it } from '@effect/vitest'
import { assertTrue, strictEqual, throws } from '@effect/vitest/utils'
import * as Redacted from 'effect/Redacted'

import { interpolate } from './Redacted.ts'

describe('interpolate', () => {
  it('joins redacted values with the surrounding text', () => {
    const secret = interpolate`${Redacted.make(123)}:${Redacted.make(222)}`

    assertTrue(Redacted.isRedacted(secret))
    strictEqual(secret.label, 'interpolated(<redacted><redacted>)')
    strictEqual(String(secret), '<redacted:interpolated(<redacted><redacted>)>')
    strictEqual(
      JSON.stringify(secret),
      '"<redacted:interpolated(<redacted><redacted>)>"',
    )
    strictEqual(Redacted.value(secret), '123:222')
    strictEqual(
      interpolate()`${Redacted.make(123)}:${Redacted.make(222)}`.label,
      secret.label,
    )
  })

  it('composes labels from each redacted part, skipping plain values', () => {
    const secret = interpolate`Bearer ${Redacted.make('tok', { label: 'token' })}:${Redacted.make(7)}@${42}`

    strictEqual(secret.label, 'interpolated(<redacted:token><redacted>)')
    strictEqual(
      String(secret),
      '<redacted:interpolated(<redacted:token><redacted>)>',
    )
    strictEqual(Redacted.value(secret), 'Bearer tok:7@42')
  })

  it('uses an explicit label instead of the composed one', () => {
    const secret = interpolate({
      label: 'session',
    })`${Redacted.make('tok', { label: 'token' })}:${42}`

    strictEqual(secret.label, 'session')
    strictEqual(String(secret), '<redacted:session>')
    strictEqual(Redacted.value(secret), 'tok:42')
    strictEqual(interpolate({ label: 'note' })`static`.label, 'note')
  })

  it('stringifies plain values, including zero', () => {
    const secret = interpolate`user=${'ada'} n=${0} id=${0n}`

    strictEqual(secret.label, undefined)
    strictEqual(String(secret), '<redacted>')
    strictEqual(Redacted.value(secret), 'user=ada n=0 id=0')
  })

  it('mixes plain and redacted interpolations', () => {
    const secret = interpolate`Bearer ${Redacted.make('tok')}@${42}`

    strictEqual(secret.label, 'interpolated(<redacted>)')
    strictEqual(Redacted.value(secret), 'Bearer tok@42')
  })

  it('wraps a template with no interpolations', () => {
    const secret = interpolate`static`

    strictEqual(secret.label, undefined)
    strictEqual(String(secret), '<redacted>')
    strictEqual(Redacted.value(secret), 'static')
  })

  it('keeps empty string interpolations', () => {
    const secret = interpolate`[${''}]`

    strictEqual(secret.label, undefined)
    strictEqual(Redacted.value(secret), '[]')
  })

  it('fails when an interpolation was wiped', () => {
    const wiped = Redacted.make('secret')
    Redacted.wipeUnsafe(wiped)

    throws(
      () => {
        interpolate`token=${wiped}`
      },
      error => {
        strictEqual(
          error instanceof Error ? error.message : String(error),
          'Unable to get redacted value',
        )
      },
    )
  })
})
