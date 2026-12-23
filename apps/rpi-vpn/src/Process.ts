import { fn } from '@evadev/effect-helpers/Effect.ts'
import { TaggedMessageError } from '@evadev/effect-helpers/Errors.ts'

import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import type { ChildProcessSpawner, CommandLine } from 'effect/process'
import { ChildProcess } from 'effect/process'
import type * as Scope from 'effect/Scope'
import * as Stream from 'effect/Stream'

import { PATH_ENV_NAME } from './constants.ts'
import { Paths } from './Paths.ts'

const method = fn`Process`

// Tagged-template wrappers over the Effect ChildProcessSpawner, in the same
// shape as Effect's own ChildProcess.make`` and the
// `layerFromCmdToPipeMdThrough` helper in github-extract-issues: binary,
// flags and args are written as one command line, and each interpolation is
// a single argument (an array interpolation splays out as several). Short
// commands capture output; install helpers inherit stdio so sudo/apt
// prompts stay interactive. E.g.
//   runCapture`systemctl is-active ${paths.singBoxUnitName}`
//   runCaptureOrEcho`${singBoxPath} check --config ${configPath}`

export class ProcessError extends TaggedMessageError<ProcessError>()(
  'ProcessError',
) {}

export interface CaptureResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

const decodeChunks = (chunks: ReadonlyArray<Uint8Array>): string =>
  chunks.map(chunk => new TextDecoder().decode(chunk)).join('')

const { runCaptureCommand } = method('runCaptureCommand')(function* (
  command: ChildProcess.StandardCommand,
): Effect.fn.Return<
  CaptureResult,
  PlatformError,
  ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
> {
  const handle = yield* command
  const stdoutFiber = yield* Stream.runCollect(handle.stdout).pipe(
    Effect.forkChild,
  )
  const stderrFiber = yield* Stream.runCollect(handle.stderr).pipe(
    Effect.forkChild,
  )
  const code = yield* handle.exitCode
  const stdout = decodeChunks([...(yield* Fiber.join(stdoutFiber))])
  const stderr = decodeChunks([...(yield* Fiber.join(stderrFiber))])
  return { code: Number(code), stdout, stderr } satisfies CaptureResult
}, Effect.scoped)

export const runCapture = (
  templates: TemplateStringsArray,
  ...expressions: ReadonlyArray<CommandLine.TemplateExpression>
) => runCaptureCommand(ChildProcess.make(templates, ...expressions))

export const runCaptureOrEcho = (
  templates: TemplateStringsArray,
  ...expressions: ReadonlyArray<CommandLine.TemplateExpression>
) =>
  Effect.orElseSucceed(
    runCapture(templates, ...expressions),
    (): CaptureResult => ({
      code: -1,
      stdout: '',
      stderr: 'spawn failed',
    }),
  )

const inheritOptions = {
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
} as const

const { runInheritCommand } = method('runInheritCommand')(function* (
  command: ChildProcess.StandardCommand,
) {
  const handle = yield* command
  return Number(yield* handle.exitCode)
}, Effect.scoped)

export const runInherit = (
  templates: TemplateStringsArray,
  ...expressions: ReadonlyArray<CommandLine.TemplateExpression>
) =>
  runInheritCommand(
    ChildProcess.make(inheritOptions)(templates, ...expressions),
  )

const { runInheritCheckedCommand } = method('runInheritCheckedCommand')(
  function* (command: ChildProcess.StandardCommand) {
    const code = yield* runInheritCommand(command)
    if (code !== 0)
      return yield* ProcessError.fromMessage`${[command.command, ...command.args].join(' ')} exited with ${code}`
  },
)

export const runInheritChecked = (
  templates: TemplateStringsArray,
  ...expressions: ReadonlyArray<CommandLine.TemplateExpression>
) =>
  runInheritCheckedCommand(
    ChildProcess.make(inheritOptions)(templates, ...expressions),
  )

// PATH lookup (the manager always finds sing-box this way; how it got into
// PATH — SagerNet APT — is the install helper's business, not the daemon's).
export const { findInPath } = method('findInPath')(function* (name: string) {
  const paths = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const pathEnv = yield* Config.option(Config.String(PATH_ENV_NAME))
  const dirs = Option.getOrElse(pathEnv, () => '')
    .split(':')
    .filter(dir => dir !== '')
  for (const dir of dirs) {
    const candidate = paths.inPath(dir, name)
    if (yield* fs.exists(candidate)) return Option.some(candidate)
  }
  return Option.none<string>()
})
