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
//   runCapture`systemctl is-active ${singBoxUnitName}`
//   runCaptureOrEcho`${singBoxBinFilePath} check --config ${configPath}`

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

export const runInherit = (
  templates: TemplateStringsArray,
  ...expressions: ReadonlyArray<CommandLine.TemplateExpression>
) =>
  runInheritCommand(
    ChildProcess.make(inheritOptions)(templates, ...expressions),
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
export const { findInPath } = method('findInPath')(function* (
  binaryFileName: string,
) {
  const { inPath } = yield* Paths
  const fs = yield* FileSystem.FileSystem
  const pathEnvOption = yield* Config.option(Config.String(PATH_ENV_NAME))
  const pathEnvDirPaths = Option.getOrElse(pathEnvOption, () => '')
    .split(':')
    .filter(pathEnvDirPath => pathEnvDirPath !== '')
  for (const pathEnvDirPath of pathEnvDirPaths) {
    const candidateFilePath = inPath(pathEnvDirPath, binaryFileName)
    if (yield* fs.exists(candidateFilePath))
      return Option.some(candidateFilePath)
  }
  return Option.none<string>()
})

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
  const childProcessHandle = yield* command
  const stdoutChunksFiber = yield* Stream.runCollect(
    childProcessHandle.stdout,
  ).pipe(Effect.forkChild)
  const stderrChunksFiber = yield* Stream.runCollect(
    childProcessHandle.stderr,
  ).pipe(Effect.forkChild)
  const childProcessExitCode = yield* childProcessHandle.exitCode
  const stdoutString = decodeChunks([...(yield* Fiber.join(stdoutChunksFiber))])
  const stderrString = decodeChunks([...(yield* Fiber.join(stderrChunksFiber))])
  return {
    code: Number(childProcessExitCode),
    stdout: stdoutString,
    stderr: stderrString,
  } satisfies CaptureResult
}, Effect.scoped)

const inheritOptions = {
  stdin: 'inherit',
  stdout: 'inherit',
  stderr: 'inherit',
} as const

const { runInheritCommand } = method('runInheritCommand')(function* (
  command: ChildProcess.StandardCommand,
) {
  const childProcessHandle = yield* command
  return Number(yield* childProcessHandle.exitCode)
}, Effect.scoped)

const { runInheritCheckedCommand } = method('runInheritCheckedCommand')(
  function* (command: ChildProcess.StandardCommand) {
    const commandExitCode = yield* runInheritCommand(command)
    if (commandExitCode !== 0)
      return yield* ProcessError.fromMessage`${[command.command, ...command.args].join(' ')} exited with ${commandExitCode}`
  },
)
