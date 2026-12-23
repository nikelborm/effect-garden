import * as Schema from 'effect/Schema'

import {
  HyTwoUrlFilter,
  HyTwoUrlParts,
  HyTwoUrlPartsEncodedFromUrlTransformation,
  LinkUrl,
} from './1LinkBaseToUrlParts.ts'
import { HyTwoParts, hyTwoPartsTransformation } from './2UrlPartsToParts.ts'
import {
  HyTwoOutbound,
  hyTwoOutboundFromHyTwoPartsTransformation,
} from './3PartsToOutbound.ts'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const HyTwoLink = LinkUrl.pipe(
  Schema.check(HyTwoUrlFilter),
  Schema.decodeTo(HyTwoUrlParts, HyTwoUrlPartsEncodedFromUrlTransformation),
  Schema.decodeTo(HyTwoParts, hyTwoPartsTransformation),
  Schema.decodeTo(HyTwoOutbound, hyTwoOutboundFromHyTwoPartsTransformation),
  Schema.revealCodec,
)
