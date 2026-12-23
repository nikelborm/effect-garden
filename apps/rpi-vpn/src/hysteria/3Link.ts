import * as Schema from 'effect/Schema'

import { LinkUrl } from '../common.ts'
import {
  HyTwoUrlFilter,
  HyTwoUrlPartsEncodedFromUrlTransformation,
  HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded,
} from './1LinkBaseToUrlParts.ts'
import {
  HyTwoOutbound,
  HyTwoOutboundTypeFromHyTwoUrlPartsTypeTransformation,
} from './2UrlPartsToOutbound.ts'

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
