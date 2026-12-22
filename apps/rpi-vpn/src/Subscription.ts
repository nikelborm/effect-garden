import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Schema from 'effect/Schema'
import * as SchemaGetter from 'effect/SchemaGetter'
import * as SchemaTransformation from 'effect/SchemaTransformation'

import {
  Hysteria2Link,
  Hysteria2Outbound,
  Hysteria2Parts,
  Hysteria2UrlParts,
} from './Hysteria2.ts'
import { SshLink, SshOutbound, SshParts, SshUrlParts } from './Ssh.ts'

// sing-box outbounds (upstream 1.14 schema) produced from subscription URIs.
// Per-protocol URI parsing lives in `./Hysteria2.ts` and `./Ssh.ts`; this
// module unions their link codecs into one subscription document.

export class SubscriptionError extends TaggedMessageError<SubscriptionError>()(
  'SubscriptionError',
) {}

export {
  Hysteria2Link,
  Hysteria2Outbound,
  Hysteria2Parts,
  Hysteria2UrlParts,
  SshLink,
  SshOutbound,
  SshParts,
  SshUrlParts,
}

export const SubscriptionOutbound = Schema.Union([
  Hysteria2Outbound,
  SshOutbound,
])

export type SubscriptionOutbound = Hysteria2Outbound | SshOutbound

export const SubscriptionLink = Schema.Union([Hysteria2Link, SshLink])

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
