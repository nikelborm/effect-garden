import { fn } from '@evadev/effect-helpers/Effect.ts'

import * as Digest from 'effect/crypto/Digest'

const method = fn`Hash`

// SHA-256 as lowercase hex via the `effect/crypto` Digest service (provided
// by `BunCrypto.layerDigest` in main.ts). Digest works on bytes, hence the
// shared encoder.
const encoder = new TextEncoder()

export const { sha256Hex } = method('sha256Hex')(function* (text: string) {
  const digest = yield* Digest.Digest
  return yield* digest.digestHex(Digest.sha256, encoder.encode(text))
})
