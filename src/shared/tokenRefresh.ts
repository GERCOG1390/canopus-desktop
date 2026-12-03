// A token refresh answers later than it was asked. By then the pilot may have logged the character out, or logged
// it in again (a new refresh token): the answer is kept only if the character still has the token it was asked for.

/** Whether a refresh made with `used` may be saved, given the character's token now. */
export function keepRefreshed(now: { refreshToken: string } | undefined, used: string): boolean {
  return !!now && now.refreshToken === used
}
