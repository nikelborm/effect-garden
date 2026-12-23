import * as Schema from 'effect/Schema'

import {
  isSshUrl,
  LinkUrl,
  SshUrlParts,
  sshUrlPartsTransformation,
} from './1LinkBaseToUrlParts.ts'
import { SshParts, sshPartsTransformation } from './2UrlPartsToParts.ts'
import { SshOutbound, sshOutboundTransformation } from './3PartsToOutbound.ts'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const SshLink = LinkUrl.pipe(
  Schema.check(isSshUrl),
  Schema.decodeTo(SshUrlParts, sshUrlPartsTransformation),
  Schema.decodeTo(SshParts, sshPartsTransformation),
  Schema.decodeTo(SshOutbound, sshOutboundTransformation),
  Schema.revealCodec,
)
