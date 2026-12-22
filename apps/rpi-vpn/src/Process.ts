import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import type { PlatformError } from 'effect/PlatformError'
import type { ChildProcessSpawner } from 'effect/process'
import { ChildProcess } from 'effect/process'
import type * as Scope from 'effect/Scope'
import * as Stream from 'effect/Stream'

import { RpiVpnError } from './Errors.ts'

// Small wrappers over the Effect ChildProcessSpawner. Short commands are run
// capturing output; install helpers run with inherited stdio so sudo/apt
// prompts stay interactive.

export interface CaptureResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

const decodeChunks = (chunks: ReadonlyArray<Uint8Array>): string =>
  chunks.map(chunk => new TextDecoder().decode(chunk)).join('')

export const runCapture = (command: string, args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* (): Effect.fn.Return<
      CaptureResult,
      PlatformError,
      ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
    > {
      const handle = yield* ChildProcess.make(command, [...args])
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
    }),
  )

export const runCaptureOrEcho = (
  command: string,
  args: ReadonlyArray<string>,
) =>
  runCapture(command, args).pipe(
    Effect.orElseSucceed(
      (): CaptureResult => ({
        code: -1,
        stdout: '',
        stderr: 'spawn failed',
      }),
    ),
  )

export const runInherit = (command: string, args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* ChildProcess.make(command, [...args], {
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      })
      return Number(yield* handle.exitCode)
    }),
  )

export const runInheritChecked = (
  command: string,
  args: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const code = yield* runInherit(command, args)
    if (code !== 0)
      return yield* new RpiVpnError({
        message: `${command} ${args.join(' ')} exited with ${code}`,
      })
  })

// PATH lookup (the manager always finds sing-box this way; how it got into
// PATH — SagerNet APT — is the install helper's business, not the daemon's).
export const findInPath = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const pathEnv = yield* Config.String('PATH').pipe(Config.option)
    const dirs = Option.getOrElse(pathEnv, () => '')
      .split(':')
      .filter(dir => dir !== '')
    for (const dir of dirs) {
      const candidate = `${dir}/${name}`
      if (yield* fs.exists(candidate)) return Option.some(candidate)
    }
    return Option.none<string>()
  })

export const sha256 = (text: string): string =>
  new Bun.CryptoHasher('sha256').update(text).digest('hex')
