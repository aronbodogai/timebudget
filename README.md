# Time Budget

Time Budget is an original phone-first party game inspired by the time auction in [The Devil’s Plan: Death Room](https://www.netflix.com/title/81653386). The default auction gives each player ten minutes across 19 rounds. The host can set the starting bank and round count in the lobby. The five-second countdown starts when every player with time left is holding the bid button, and bots count as ready automatically. Release during the countdown to pass for free. The longest hold earns a victory token each round. The top finisher gets a Piece, and the bottom finisher is eliminated. Remaining time breaks ties. If that is equal too, a tied round awards no token, and a tied final position awards no Piece or elimination.

## Local play

```sh
npm ci
npm run dev
```

Use Node 24.16.0 and open `http://localhost:5173`. For a party on your own LAN, run `npm run dev -- --host` and open the printed LAN URL on the host device before generating a QR code. Permit port 5173 on the private network while playing. Stop the dev server afterward.

Create a room, share its link or QR code, and start with at least two seats. Add bots to play from one browser. Open `/tv` on the TV, scan its QR code with the host's phone, and approve it in the browser where the host created the room. You can also use **Pair a TV** in the lobby to generate a six-digit code and enter it on the TV along with the room code. Keep the same browser and room link to resume your seat.

Choose **Spectate** when joining or open `/watch?room=CODE` to observe a room with its code. Observers see each player's remaining time after each round.

Regenerate the English and Hungarian rules videos after editing their captions with `node scripts/generate-rules-videos.mjs`. The script uses Playwright Chromium and FFmpeg with `libx264`. Pass the FFmpeg executable path as the first argument if it is outside `PATH`.

## Quality gate

```sh
npx playwright install chromium
npm run check
```

Install TruffleHog 3.100.1 from its [official release](https://github.com/trufflesecurity/trufflehog/releases/tag/v3.100.1). Put it on `PATH` or set `TRUFFLEHOG_PATH`. On a machine with Chrome already installed, set `PLAYWRIGHT_CHANNEL=chrome` to use it for the browser test.

The gate checks types, engine and Worker tests, the production build, an entire browser auction, translation and license manifests, and TruffleHog. Review the acceptance status and phone smoke test in [the NFR](NON_FUNCTIONAL_REQUIREMENTS.md).

## Cloudflare release

Cloudflare Workers Builds deploys `timebudget.aroncreates.com` on every push to `main`. It runs `npm run build` and then `npm run deploy` against the generated Worker configuration. The Cloudflare build settings supply the Node version and pass `CF_ACCESS_TEAM_URL` and `CF_ACCESS_AUD` to the Worker at deploy time.

Configure a self-hosted Cloudflare Access app with Managed OAuth on `timebudget.aroncreates.com/mcp`. Set the team URL and audience to that application’s values. Browser play remains open to guests. Verify an unauthorized MCP call gets 401 and an authorized client can create, join, read, wait, and bid before opening the site to players. [Managed OAuth documentation](https://developers.cloudflare.com/changelog/post/2026-03-20-managed-oauth/)

GitHub Actions runs the required `quality` check on pull requests and on `main`. Present local UI changes before release. Pull requests merge automatically after required checks pass unless the owner asks to hold the release. Cloudflare deploys from `main`. Verify the live deployment after merge. Cloudflare branch previews are disabled.
