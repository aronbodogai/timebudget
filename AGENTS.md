# Agent instructions

When user request requires major work, ask for confirmation.
Prefer built-in soltuins. When minor change to the requirement would allow for easier implementation, ask the user.

## Workflow
- Work on a branch and open a pull request to protected `main`. Enable GitHub auto-merge while the required CI checks are pending. If they have already passed, merge the pull request. Cloudflare deploys from `main`. Verify the deployment on the live site. Honor any request to hold a release.
- No commit signing (`commit.gpgsign=false`).
- Use the local Dev environment. Present UI changes before deploying them.
- Local checks: `npm run typecheck`, `npm test`, `npm run test:e2e`. Dev server: `npm run dev` (5173); restart it if the worker keeps a failed import after file moves.

## Rules of the code
- Visual source of truth: `design.md`.
- Every UI string lives in `src/shared/i18n/{en,hu,ko}.json`.
- Record decisions in `DECISIONS.md`.
- Script: `NARRATION.md`; captions `ex.s1`–`ex.s10` must match the audio.
