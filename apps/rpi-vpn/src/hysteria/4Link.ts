import * as Schema from 'effect/Schema'

import {
  HyTwoUrlFilter,
  HyTwoUrlPartsEncodedFromUrlTransformation,
  HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded,
  LinkUrlFromString,
} from './1LinkBaseToUrlParts.ts'
import {
  HyTwoPartsTypeFromHyTwoPartsEncoded,
  HyTwoPartsTypeFromHyTwoUrlPartsTypeTransformation,
} from './2UrlPartsToParts.ts'
import {
  HyTwoOutbound,
  HyTwoOutboundFromHyTwoPartsTransformation,
} from './3PartsToOutbound.ts'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const HyTwoLink = LinkUrlFromString.pipe(
  Schema.check(HyTwoUrlFilter),
  Schema.decodeTo(
    HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded,
    HyTwoUrlPartsEncodedFromUrlTransformation,
  ),
  Schema.decodeTo(
    HyTwoPartsTypeFromHyTwoPartsEncoded,
    HyTwoPartsTypeFromHyTwoUrlPartsTypeTransformation,
  ),
  Schema.decodeTo(HyTwoOutbound, HyTwoOutboundFromHyTwoPartsTransformation),
  Schema.revealCodec,
)
