import * as Schema from 'effect/Schema'

import {
  HyTwoUrlPartsTypeFromString,
  LinkUrlFromString,
} from './1LinkBaseToUrlParts.ts'
import {
  HyTwoOutbound,
  HyTwoOutboundTypeFromHyTwoUrlPartsTypeTransformation,
} from './2UrlPartsToOutbound.ts'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const HyTwoLink = LinkUrlFromString.pipe(
  Schema.decodeTo(HyTwoUrlPartsTypeFromString),
  Schema.decodeTo(
    HyTwoOutbound,
    HyTwoOutboundTypeFromHyTwoUrlPartsTypeTransformation,
  ),
  Schema.revealCodec,
)
