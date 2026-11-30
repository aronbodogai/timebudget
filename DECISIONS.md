# Decisions

## 2026-11-30

- Share the animated Time Bank walkthrough between the landing page and rules dialog. Number the chapter buttons and make the written rules and video expandable. Step nine covers elimination across captions, narration, and videos.
- Replace the visible chapter numbers and counter with progress marks. Keep chapter numbers and captions in the accessible button names.
- Use each browser's language preference throughout the game and remove the room language control from the lobby. Retain the room language field for API and replay compatibility.
- Explain in chapter nine that the player with the most victory tokens wins and the player with the fewest is eliminated. Cover tie-breaking in chapter ten.
- Remove the standalone rules videos. Offer the interactive walkthrough and written rules in How to play.
- Lead the completed auction with the overall winner and elimination. Show the final ranks and each round's winner, tie, or lack of bids using the published round history.
- After the auction, show exact spending by player and round to authenticated browser players, spectators, and paired TVs. Reconstruct and cache this data from the room's saved actions. Keep the live round view private.
- Let browser hosts choose to play or observe at creation. Give observer hosts a dedicated credential with host controls and observer visibility. Players and bots fill the auction seats.
- Move the host observer choice into the lobby. Keep the same host credential when changing roles. Allow the host to remove bots from the lobby roster. Record both changes in the replay and keep seat IDs unique after removals.

## 2026-11-29

- Let the host choose 1–24 rounds and a starting bank between one second and 60 minutes in the lobby. Keep 19 rounds and ten minutes as defaults. Show the room's settings to everyone and include setup changes in replays.
- Begin each countdown when all seats with time left are holding. Bots count as ready automatically. Releasing before the countdown starts withdraws readiness, and releasing during the countdown passes for free. In-progress rooms and saved replays from before this rule use their original round timing.
- Use green for a funded bid button, red for a hold, and gray for an empty time bank. Suppress the native touch highlight on the button.
- Leave outcomes tied when remaining time is equal too. A tied round awards no token. A tied final position is shared, with no Piece or elimination for that position.
- Let anyone with the room code choose Spectate or open `/watch?room=CODE`. Keep observer credentials separate from player and TV credentials. Show observers the latest settled balances and update them with each published result.
- Make each Time Bank walkthrough marker jump to the start of its corresponding narration section and play it.
- Open TV pairing directly at `/tv`. Keep the room code in the URL after pairing so the TV can reconnect after reloading. Store TV and player credentials separately so both can join the same room from one browser.
- Let the host scan the TV's QR code and approve the connection from the browser where they created the room. The code authorizes a single room for five minutes. The TV redeems approval using a separate credential and can still use the six-digit form.
- Use a transparent Time Budget favicon. Outline the amber stopwatch in charcoal so it stays legible on light and dark browser tabs.

## 2026-11-28

- Use a five-second entry window. Holding through the deadline commits the player and starts charging their bank. An early release during the window passes for free and ends that player's entry for this round.
- Charge and compare exact server milliseconds. Public results are announced on 2.5-second boundaries after everyone has released, when bids exist. This keeps the precise last release time out of public frames at the cost of a short result delay. The next round starts four seconds after the result.
- Compare equal bids by remaining time. Rank the final standings by tokens and then remaining time. Empty rounds award no token.
- Reveal exact time balances with the final standings. During play, browser and MCP views show a player their own bid status and whether they have time to bid. Exact balances and bid amounts stay on the server. Replays expose the timed inputs only after the auction and pseudonymize display names.
- Measure holds on the Worker. A network drop leaves an accepted hold running until release or exhaustion. The client attempts to release when backgrounded and restores a stop control after reconnect. Durable Object alarms advance the auction during a disconnect.
- Give each room a SQLite-backed Durable Object. Store hashed credentials, a snapshot, action records, and deadlines. Use a private projection for WebSockets and MCP. Use separate Durable Objects to apply exact rolling request limits by IP or authenticated agent.
- Use the workspace's local preview workflow and a public GitHub repository. Protect `main` with pull requests and the `quality` check. Deploy to the configured Cloudflare custom domain from `main`.
- Keep the imported general NFR targets. Translate stock prices, boards and trading tests into the auction’s round, seat and bid checks. Keep the imported hosted MCP and login requirements.
- Bundle the English narration from ElevenLabs Creative Studio using Don and Eleven v4. The project is noncommercial and the recordings use the free plan, so include `elevenlabs.io` in the narration titles in the footer and clip metadata. Play the bundled audio locally.
- Require English and Hungarian for localization acceptance. Keep Korean available as an optional locale.
- Bundle English and Hungarian captioned rules videos generated from the same catalogs as the written rules. Load them when a player opens and plays the video.
- Use the landing-page Time Bank and rules dialog to play the same walkthrough. Offer mute and a saved volume setting wherever a local narration track is available.
- Put the Time Bank playback controls above the dial. Show the Play, Pause, or Restart label next to its icon.
- Use Cloudflare Workers Builds for production pushes to `main`. GitHub Actions runs the required quality checks before pull requests can merge.
- Auto-merge pull requests once the required checks pass unless the owner asks to hold a release. Verify the Cloudflare deployment afterward.
