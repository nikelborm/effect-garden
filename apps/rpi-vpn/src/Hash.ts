import * as Digest from 'effect/crypto/Digest'
import * as Effect from 'effect/Effect'

// SHA-256 as lowercase hex via the `effect/crypto` Digest service (provided
// by `BunCrypto.layerDigest` in main.ts). Digest works on bytes, hence the
// shared encoder.
const encoder = new TextEncoder()

export const sha256Hex = Effect.fn(function* (text: string) {
  const digest = yield* Digest.Digest
  return yield* digest.digestHex(Digest.sha256, encoder.encode(text))
})
