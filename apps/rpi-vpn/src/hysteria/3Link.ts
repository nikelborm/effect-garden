import * as Schema from 'effect/Schema'

import {
  HyTwoUrlFilter,
  HyTwoUrlPartsEncodedFromUrlTransformation,
  HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded,
  LinkUrl,
} from './1LinkBaseToUrlParts.ts'
import {
  HyTwoOutbound,
  HyTwoOutboundTypeFromHyTwoUrlPartsTypeTransformation,
} from './2UrlPartsToOutbound.ts'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const HyTwoLink = LinkUrl.pipe(
  Schema.check(HyTwoUrlFilter),
  Schema.decodeTo(
    HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded,
    HyTwoUrlPartsEncodedFromUrlTransformation,
  ),
  Schema.decodeTo(
    HyTwoOutbound,
    HyTwoOutboundTypeFromHyTwoUrlPartsTypeTransformation,
  ),
  Schema.revealCodec,
)
