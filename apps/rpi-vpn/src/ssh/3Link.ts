import * as Schema from 'effect/Schema'

import {
  isSshUrl,
  LinkUrl,
  SshUrlParts,
  sshUrlPartsTransformation,
} from './1LinkBaseToUrlParts.ts'
import {
  SshOutbound,
  sshOutboundFromUrlPartsTransformation,
} from './2UrlPartsToOutbound.ts'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const SshLink = LinkUrl.pipe(
  Schema.check(isSshUrl),
  Schema.decodeTo(SshUrlParts, sshUrlPartsTransformation),
  Schema.decodeTo(SshOutbound, sshOutboundFromUrlPartsTransformation),
  Schema.revealCodec,
)
