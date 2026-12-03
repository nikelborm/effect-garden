import * as Redacted from 'effect/Redacted'

type InterpolatedValue = string | number | bigint

type Interpolated = InterpolatedValue | Redacted.Redacted<InterpolatedValue>

const interpolatedToString = (part: Interpolated): string =>
  String(Redacted.isRedacted(part) ? Redacted.value(part) : part)

/**
 * Builds one redacted string from a template literal.
 *
 * **When to use**
 *
 * Use to join sensitive values with surrounding text while keeping the combined
 * result redacted in string, JSON, and inspection output.
 *
 * **Details**
 *
 * A normal template literal stringifies a `Redacted` value as `<redacted>`.
 * This function reads each stored value instead. Every interpolation is
 * converted with `String`, then the combined text is wrapped in a new
 * `Redacted<string>`.
 *
 * Use it directly as a template tag. Pass `{ label }` first when the result
 * should use that label instead of the composed one: `interpolate({ label })`.
 * When at least one interpolation is `Redacted` and no label is passed, the
 * result label lists those parts in order, using each part's own redacted
 * string: `interpolated(<redacted:user><redacted>)`. Plain interpolations are
 * left out.
 *
 * **Gotchas**
 *
 * A wiped interpolation fails with the same error as {@link Redacted.value}. The result
 * still stores the combined string, so `Redacted.value` reveals every part.
 *
 * **Example** (Combining redacted values)
 *
 * ```ts import.meta.vitest
 * import { Redacted } from "effect"
 *
 * const secret = Redacted.interpolate`${Redacted.make(123)}:${Redacted.make(222)}`
 * const named = Redacted.interpolate({ label: "session" })`${Redacted.make(123)}:${Redacted.make(222)}`
 *
 * String(secret) // => "<redacted:interpolated(<redacted><redacted>)>"
 * secret.label // => "interpolated(<redacted><redacted>)"
 * named.label // => "session"
 * Redacted.value(secret) // => "123:222"
 * ```
 *
 * @see {@link Redacted.make} for wrapping one value
 *
 * @stability stable
 * @category constructors
 * @since 4.2.0
 */
type InterpolateOptions = {
  readonly label?: string | undefined
}

const isTemplateStrings = (
  value: TemplateStringsArray | InterpolateOptions,
): value is TemplateStringsArray => Array.isArray(value)

const interpolateWith = (
  options: InterpolateOptions | undefined,
  strings: TemplateStringsArray,
  parts: ReadonlyArray<Interpolated>,
): Redacted.Redacted<string> => {
  const composed = parts.reduce<{
    readonly text: string
    readonly redactedLabel: string | undefined
  }>(
    (acc, part, index) => ({
      text: acc.text + (strings[index] ?? '') + interpolatedToString(part),
      redactedLabel: Redacted.isRedacted(part)
        ? `${acc.redactedLabel ?? ''}${String(part)}`
        : acc.redactedLabel,
    }),
    { text: '', redactedLabel: undefined },
  )
  const text = composed.text + (strings[parts.length] ?? '')
  const label =
    options?.label ??
    (composed.redactedLabel === undefined
      ? undefined
      : `interpolated(${composed.redactedLabel})`)
  return label === undefined
    ? Redacted.make(text)
    : Redacted.make(text, { label })
}

export function interpolate(
  strings: TemplateStringsArray,
  ...parts: ReadonlyArray<Interpolated>
): Redacted.Redacted<string>
export function interpolate(
  options?: InterpolateOptions,
): (
  strings: TemplateStringsArray,
  ...parts: ReadonlyArray<Interpolated>
) => Redacted.Redacted<string>
export function interpolate(
  optionsOrStrings?: TemplateStringsArray | InterpolateOptions,
  ...parts: ReadonlyArray<Interpolated>
):
  | Redacted.Redacted<string>
  | ((
      strings: TemplateStringsArray,
      ...parts: ReadonlyArray<Interpolated>
    ) => Redacted.Redacted<string>) {
  if (optionsOrStrings !== undefined && isTemplateStrings(optionsOrStrings)) {
    return interpolateWith(undefined, optionsOrStrings, parts)
  }
  return (strings, ...tagParts) =>
    interpolateWith(optionsOrStrings, strings, tagParts)
}
