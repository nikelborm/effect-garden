import * as Schema from 'effect/Schema'

import { LinkUrl } from '../common.ts'
import {
  isSshUrl,
  SshUrlParts,
  sshUrlPartsTransformation,
} from './1LinkBaseToUrlParts.ts'
import {
  SshOutbound,
  sshOutboundFromUrlPartsTransformation,
} from './2UrlPartsToOutbound.ts'

export const SshLink = LinkUrl.pipe(
  Schema.check(isSshUrl),
  Schema.decodeTo(SshUrlParts, sshUrlPartsTransformation),
  Schema.decodeTo(SshOutbound, sshOutboundFromUrlPartsTransformation),
  Schema.revealCodec,
)
