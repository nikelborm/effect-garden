import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import { HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded } from './hysteria/1LinkBaseToUrlParts.ts'
import { HyTwoPartsTypeFromHyTwoPartsEncoded } from './hysteria/2UrlPartsToParts.ts'
import {
  HyTwoOutbound,
  type HyTwoOutboundType,
} from './hysteria/3PartsToOutbound.ts'
import { HyTwoLink } from './hysteria/4Link.ts'
import { SshUrlParts } from './ssh/1LinkBaseToUrlParts.ts'
import { SshParts } from './ssh/2UrlPartsToParts.ts'
import { SshOutbound } from './ssh/3PartsToOutbound.ts'
import { SshLink } from './ssh/4Link.ts'

// sing-box outbounds (upstream 1.14 schema) produced from subscription URIs.
// Per-protocol URI parsing lives in `./hysteria/` and `./ssh/`; this
// module unions their link codecs into one subscription document.

export class SubscriptionError extends TaggedMessageError<SubscriptionError>()(
  'SubscriptionError',
) {}

export {
  HyTwoLink,
  HyTwoOutbound,
  HyTwoPartsTypeFromHyTwoPartsEncoded as HyTwoParts,
  HyTwoUrlPartsTypeFromHyTwoUrlPartsEncoded as HyTwoUrlParts,
  SshLink,
  SshOutbound,
  SshParts,
  SshUrlParts,
}

export const SubscriptionOutbound = Schema.Union([HyTwoOutbound, SshOutbound])

export type SubscriptionOutbound = HyTwoOutboundType | SshOutbound

export const SubscriptionLink = Schema.Union([HyTwoLink, SshLink])

const splitLines = SchemaGetter.split<string>({ separator: '\n' })
const nonBlankLines = SchemaGetter.transform<
  ReadonlyArray<string>,
  ReadonlyArray<string>
>(lines => lines.filter(line => line.trim() !== ''))
const linesFromString = SchemaGetter.compose(splitLines, nonBlankLines)
const stringFromLines = SchemaGetter.transform<string, ReadonlyArray<string>>(
  lines => lines.join('\n'),
)
const linesTransformation = SchemaTransformation.makeTransformation({
  decode: linesFromString,
  encode: stringFromLines,
})

const PlainSubscriptionDocument = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(SubscriptionLink), linesTransformation),
)

const stripWhitespace = SchemaGetter.transform<string, string>(text =>
  text.replace(/\s+/g, ''),
)
const stripWhitespaceTransformation = SchemaTransformation.makeTransformation({
  decode: stripWhitespace,
  encode: SchemaGetter.passthrough<string>(),
})

// Whole-document base64 of a link list, or the link list itself. Other
// Throne formats (Clash YAML, sing-box JSON, SIP008) are deliberately out of
// scope v1: the subscription this targets is a base64 link list. Encoding a
// document picks the plain link list (the first union member).
const Base64SubscriptionDocument = Schema.String.pipe(
  Schema.decodeTo(
    Schema.Array(SubscriptionLink),
    stripWhitespaceTransformation.pipe(
      // `stringFromBase64String` rejects whitespace and Throne wraps the
      // subscription, so strip whitespace on the Encoded side first.
      SchemaTransformation.composeTransformation(
        SchemaTransformation.stringFromBase64String,
      ),
      SchemaTransformation.composeTransformation(linesTransformation),
    ),
  ),
)

export const SubscriptionDocument = Schema.Union([
  PlainSubscriptionDocument,
  Base64SubscriptionDocument,
]).check(Schema.isMinLength(1))

export const decodeSubscriptionDocument =
  Schema.decodeEffect(SubscriptionDocument)
export const encodeSubscriptionDocument =
  Schema.encodeEffect(SubscriptionDocument)
