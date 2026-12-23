import { fn } from '@evadev/effect-helpers/Effect.ts'

import * as Digest from 'effect/crypto/Digest'

const method = fn`Hash`

export const { sha256Hex } = method('sha256Hex')(function* (
  textToHash: string,
) {
  const digest = yield* Digest.Digest
  return yield* digest.digestHex(
    Digest.sha256,
    utf8TextEncoder.encode(textToHash),
  )
})

// SHA-256 as lowercase hex via the `effect/crypto` Digest service (provided
// by `BunCrypto.layerDigest` in main.ts). Digest works on bytes, hence the
// shared encoder.
const utf8TextEncoder = new TextEncoder()
