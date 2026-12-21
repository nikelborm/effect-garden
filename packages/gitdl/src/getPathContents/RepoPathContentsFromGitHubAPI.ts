import type { Octokit } from '@octokit/core'
import { RequestError } from '@octokit/request-error'
import type { Endpoints, OctokitResponse } from '@octokit/types'

import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'

import {
  type GitHubApiAuthRatelimitedError,
  type GitHubApiBadCredentialsError,
  type GitHubApiGeneralServerError,
  type GitHubApiGeneralUserError,
  GitHubApiNoCommitFoundForGitRefError,
  type GitHubApiRatelimitedError,
  GitHubApiRepoIsEmptyError,
  GitHubApiThingNotExistsOrYouDontHaveAccessError,
  parseCommonGitHubApiErrors,
} from '../commonErrors.ts'
import { InputConfigTag } from '../configContext.ts'
import { OctokitTag } from '../octokit.ts'

// TODO: make better typesignature so that it actually reflects what's returned:
// stream or parsed body use params as a generic. (but generally fuck github API
// and their fucking octokit)

// TODO: octokit sucks ass consistently. it can't even release 2 versions with
// making one available consistenlt with others which creates v18 and v19
// versions of @octokit/types and I had to manually declare the type
export const RepoPathContentsFromGitHubAPI: (
  format: 'object' | 'raw',
  streamBody?: boolean,
) => Effect.Effect<
  Endpoints['GET /repos/{owner}/{repo}/contents/{path}']['response'],
  | Cause.UnknownError
  | RequestError
  | GitHubApiRepoIsEmptyError
  | GitHubApiNoCommitFoundForGitRefError
  | GitHubApiThingNotExistsOrYouDontHaveAccessError
  | GitHubApiBadCredentialsError
  | GitHubApiAuthRatelimitedError
  | GitHubApiRatelimitedError
  | GitHubApiGeneralServerError
  | GitHubApiGeneralUserError,
  Octokit | InputConfigTag
> = Effect.fn('getRepoPathContentsFromGitHubAPI')(function* (
  format: 'object' | 'raw',
  streamBody?: boolean,
) {
  const octokit = yield* OctokitTag

  const { gitRef, pathToEntityInRepo, repo } = yield* InputConfigTag
  // TODO: improve sitation on what's default with git ref. Better set null
  // instead of empty string? to signify it's not present actually. Also should
  // note that HEAD could mean something different when ref is not specified.
  // Should consider if we should fallback to HEAD or just not specifiying the
  // property at all.

  return yield* Effect.tryPromise({
    try: signal =>
      octokit.request('GET /repos/{owner}/{repo}/contents/{path}', {
        owner: repo.owner,
        repo: repo.name,
        path: pathToEntityInRepo,
        ...(gitRef && { ref: gitRef }),
        request: {
          signal,
          parseSuccessResponseBody: !streamBody,
        },
        mediaType: { format },
        headers: {
          'X-GitHub-Api-Version': '2022-11-28',
        },
      }),
    catch: error => {
      if (!(error instanceof RequestError))
        return new Cause.UnknownError(
          error,
          'Failed to request contents at the path inside GitHub repo',
        )

      const potentialErrorMessage = (error.response as ResponseWithError)?.data
        ?.message

      if (error.status === 404 && potentialErrorMessage)
        return parseNotFoundErrors(potentialErrorMessage, error, gitRef)

      return parseCommonGitHubApiErrors(error)
    },
  })
})

const parseNotFoundErrors = (
  potentialErrorMessage: string,
  error: RequestError,
  gitRef: string,
) => {
  if (potentialErrorMessage === 'This repository is empty.')
    return new GitHubApiRepoIsEmptyError(error)

  if (gitRef && potentialErrorMessage.startsWith('No commit found for the ref'))
    return new GitHubApiNoCommitFoundForGitRefError(error, { gitRef })

  return new GitHubApiThingNotExistsOrYouDontHaveAccessError(error)
}

type ResponseWithError = OctokitResponse<
  { message?: string } | undefined,
  number
>
