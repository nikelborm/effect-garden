import * as Schema from 'effect/Schema'
import * as SchemaTransformation from 'effect/SchemaTransformation'

// Link codec: the Encoded side is one subscription URI line and the Type
// side is the sing-box outbound above, so the outbound schema stays usable
// as plain JSON in the rendered sing-box config.
export const SubUrlFromString = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^[a-z][a-z0-9+.-]*:\/\//i)),
  // TODO: why not Schema.decodeTo(Schema.URLFromString), ??
  Schema.decodeTo(Schema.URL, SchemaTransformation.urlFromString),
  Schema.revealCodec,
)
