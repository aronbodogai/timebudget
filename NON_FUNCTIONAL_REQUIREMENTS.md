# Time Budget non-functional requirements

Adapted from the imported Mystery Stock Market requirements for the Time Budget auction. Stock, trade, and board checks apply to bids, results, and seat counts. Production targets `timebudget.aroncreates.com` on Cloudflare Workers. Local play uses the same runtime in Vite with no Internet uplink required after installation.

## Performance and capacity

| ID | Target | Check |
| --- | --- | --- |
| NFR-PERF-1 | Action and visible state propagation p95 ≤ 250 ms on local Wi-Fi with 16 seats | Timestamp a full-room game. Measure private acknowledgements at the bidder and public updates at all connected screens. |
| NFR-PERF-2 | Bot actions, engine settlement and broadcast ≤ 100 ms per round with 16 seats | Measure the Worker from the scheduled settlement to publication. |
| NFR-PERF-3 | Interactive on phone over LAN in ≤ 3 s and JS ≤ 300 KB gzip | Vite build report and real-phone stopwatch. |
| NFR-PERF-4 | Timer visuals sustain 60 fps on a mid-range phone and honor reduced motion | Browser Performance panel with both motion preferences. |
| NFR-PERF-5 | Narration and audio start within 500 ms of Play, with clips ≤ 250 KB | Test on a phone and check assets. |
| NFR-PERF-6 | At most 20 client messages per second per socket, with an error code on excess | Workerd test floods one socket. |
| NFR-CAP-1 | Keep performance targets with 16 players, 8 spectators, and 4 TVs per room | Full-room test and Wi-Fi measurement. |
| NFR-CAP-2 | At least five concurrent rooms without missing NFR-PERF-1 | Run five rooms and measure latency. |
| NFR-CAP-3 | 2–16 seats on phone, PC and TV | Check the roster and standings with 2, 8, and 16 seats. |
| NFR-CAP-4 | Snapshot and action log ≤ 1 MB at max seats | Measure storage after a full game. |
| NFR-CAP-5 | End after 19 rounds, with absolute bounds of 24 rounds and four hours. Clean up idle lobbies. | Engine timing and Durable Object alarm tests. |

## Reliability and fair play

| ID | Target | Check |
| --- | --- | --- |
| NFR-REL-1 | A seed and ordered actions replay to byte-identical state | Run the same log twice and compare serialized states. |
| NFR-REL-2 | Fixed-seed games keep a stable fingerprint when unrelated behavior changes | Record three bot-game fingerprints and review deliberate changes. |
| NFR-REL-3 | Resume the same seat in ≤ 3 s after reconnection. Retried bids apply once. | Kill the socket and reconnect. Check persisted sequence numbers. |
| NFR-REL-4 | Persist accepted actions before acknowledging them | Read the SQLite state after an acknowledgement and evict the Durable Object. |
| NFR-REL-5 | Room resumes after restarting Vite | Restart `npm run dev` during a match and rejoin the same seat. |
| NFR-REL-6 | Durable Object alarms advance server deadlines. The client displays time using a server offset. | Alarm tests and browser clock-skew check. |
| NFR-REL-7 | Validate all client input with Zod. Invalid messages return a code and leave state intact. | Protocol tests with malformed values. |
| NFR-SEC-1 | Players and TVs receive balances with the final standings. Observers receive settled balances with each round result. In-progress bids stay private, and a player receives only their own bid status and time eligibility. | Scan frames on every viewer role and compare browser and MCP projections. |
| NFR-SEC-2 | Server measures all bids and decides outcomes | Review intent schemas and exercise server alarm deadlines. |
| NFR-SEC-3 | 128-bit random seat credentials. The Worker stores hashes. | Check token generation and SQLite state. |
| NFR-SEC-4 | Enable LAN binding only during an event and keep the port off the public Internet | Test default and explicit host settings. |
| NFR-SEC-5 | Secrets live in ignored `.dev.vars`, the OS keychain, or GitHub/Cloudflare secrets | TruffleHog in the local gate and CI. |
| NFR-SEC-6 | Collect a display name only for browser play. Keep play free of analytics and third-party trackers. | Review browser requests and stored data. |
| NFR-SEC-7 | Per IP or authenticated agent, allow ≤ 10 room creations per hour, ≤ 10 joins per minute, and ≤ 3 open lobbies or games. Expire unstarted rooms after 30 minutes. | Exercise rolling limits and lobby expiry. |

## Usability and localization

| ID | Target | Check |
| --- | --- | --- |
| NFR-UX-1 | Phone at 360 px and up, desktop through 1920 px, and TV at 1920×1080 from 3 m. No horizontal scrolling. | Browser emulation and a TV check. |
| NFR-UX-2 | WCAG 2.2 AA contrast, keyboard controls, accessible names, and text cues for phase and results | Automated accessibility audit and keyboard-only playthrough. |
| NFR-UX-3 | `DESIGN.md` defines `:root` tokens and dark and light modes. Reserve indigo for interactions. | Review home, lobby, and auction in both themes. |
| NFR-UX-4 | A new player understands the game in ≤ 2 minutes. Offer an interactive walkthrough and written rules when entering. | Observe a first-time player on a phone. |
| NFR-UX-5 | Pop-ups support Close, Escape, and click outside. The one-time rules gate uses its acknowledgement button. | Test each dialog. |
| NFR-UX-6 | Interactive touch targets measure ≥ 44×44 px | Measure on phone layouts. |
| NFR-UX-7 | The same-origin browser favicon uses a transparent background and remains legible on light and dark browser tabs. Include 16, 32, and 48 px sizes. | Decode the icon from the live page, inspect transparency at each size, and preview it on light and dark surfaces. |
| NFR-L10N-1 | All UI strings have entries in the type-checked English (`en`) and Hungarian (`hu`) catalogs | Typecheck a missing translation key. |
| NFR-L10N-2 | Room events and errors use codes and params | Protocol review. |
| NFR-L10N-3 | Each rule caption conveys the same information in English and Hungarian | Compare the two caption catalogs. |
| NFR-L10N-4 | All room screens use the host’s game language | Join an English room from a browser using Hungarian. |
| NFR-L10N-5 | Format timers and counts with `Intl` | Check labels and timer formats in each locale. |
| NFR-L10N-6 | Review all machine-written Hungarian strings with native speakers before a party | Check the Hungarian catalog against `TRANSLATION_REVIEW.md`. |

## Maintainability and environment

| ID | Target | Check |
| --- | --- | --- |
| NFR-MNT-1 | TypeScript `strict` and `noUncheckedIndexedAccess` | `npm run typecheck`. |
| NFR-MNT-2 | Pure engine with explicit time inputs and seeded randomness | Review imports and replay traces. |
| NFR-MNT-3 | Keep timing and round configuration as typed data | Test production limits and test configuration. |
| NFR-MNT-4 | Preserve RNG order for existing game rules | Verify fixed-seed fingerprints. |
| NFR-MNT-5 | Record dated design decisions and trade-offs | Review `DECISIONS.md`. |
| NFR-MNT-6 | Pin dependency versions with a lockfile. Avoid packages published within the last 14 days on party day. | `npm ci` and check release dates when updating. |
| NFR-ENV-1 | Set up on clean Windows, macOS and Linux in 15 minutes. Pin Node and keep Wrangler and Vite project-local. | Clean `npm ci` on each platform. |
| NFR-ENV-2 | `npm run dev` starts Vite and Cloudflare workerd on port 5173. An explicit LAN bind enables phone access. | Join from a phone by QR. |
| NFR-ENV-3 | The Worker uses workerd in tests, dev, and deployment | Run the Worker suite and validate the Wrangler bundle. |
| NFR-ENV-4 | Empty `PUBLIC_ORIGIN` uses the current origin for LAN invites | Open on the LAN hostname and scan the resulting QR. |
| NFR-ENV-5 | Support the latest two Chrome, Safari, and Firefox versions on supported phone and PC platforms | Cross-browser smoke test. |
| NFR-ENV-6 | Offline LAN play. Keep assets local. | Disconnect the router uplink and play. |

`npm run check` runs typecheck, Vitest engine tests, Durable Object tests in workerd, production build, Playwright, manifest checks, and a TruffleHog filesystem scan. It stops on the first failure and targets three minutes. Engine coverage must reach 90% of lines and the viewer projection 100% of branches. Playwright completes an auction with a host, two guests, and a TV and scans WebSocket frames. Check three seeded bot games at full capacity.

The public repository backs up the code. Protect `main` with pull requests and passing CI. Display the package version and GitHub link in the app. Tag releases. Deploy through Cloudflare only after local review.

## Hosted MCP

| ID | Target | Check |
| --- | --- | --- |
| NFR-MCP-1 | Streamable HTTP MCP at `/mcp` on the same Worker | Inspect the server with an MCP client. |
| NFR-MCP-2 | Headless tools cover create, join, read, hold, release, and host setup and start | Complete an auction in an authenticated MCP client. |
| NFR-MCP-3 | Same game engine, limits, and seat projection as browser play | Compare MCP and WebSocket results. |
| NFR-MCP-4 | `wait_for_change` returns on a viewer-visible change or within 30 s | Make a bid or wait for a deadline from an MCP client. |
| NFR-MCP-5 | Derive input and output schemas from the Zod protocol. Return codes and params and localized messages where applicable. | Inspect tool schemas and success/error responses. |
| NFR-MCP-6 | Tool calls p95 ≤ 300 ms, excluding long waits | Time an authenticated client. |
| NFR-MCP-7 | Label agents in the roster. Let hosts disable agent joins. Limit each agent to 20 messages per second. | Verify join settings and message limits. |
| NFR-MCP-8 | Require Cloudflare Access Managed OAuth for MCP. Leave browser play open to guests. Bind agent actions and limits to the authenticated account. | Check unauthenticated 401 and a successful authenticated game. |

Hosts can disable agent joins to avoid giving one operator access to multiple private views through separate seats.

## Diagnostics and assets

| ID | Target | Check |
| --- | --- | --- |
| NFR-OBS-1 | Structured room event logs with round and code, excluding names and seat credentials | Inspect dev and Worker logs. |
| NFR-OBS-2 | Host can export a completed match as seeded actions for replay | Download the log and replay it. |
| NFR-OBS-3 | An uncaught client error yields a code and includes the room code in diagnostics | Inject a development error. |
| NFR-OBS-4 | Local-only `/api/health` lists rooms, sockets and alarm deadlines | Query during a local game. |
| NFR-LIC-1 | Store narration and audio locally. Record the voice, generator and date in `NARRATION.md`. | Compare the script and asset list. |
| NFR-LIC-2 | Confirm the generator's terms and attribution cover distribution | Review terms before publishing assets. |
| NFR-LIC-3 | Credit the inspiration and use original game content and artwork | Review the footer, rules and repository. |
| NFR-LIC-4 | Document bundled font and dependency licenses | Check `THIRD_PARTY.md` against the lockfile. |
| NFR-LIC-5 | Browser play uses local assets and same-origin requests | Play while offline on the LAN. |

## Phone smoke test

1. Open the LAN address on a phone and create a room.
2. Scan the room’s QR code on a second phone and join.
3. Pair a TV and check that its display is readable from 3 m.
4. Dismiss the rules gate and confirm that written rules remain accessible.
5. Start with at least two seats and opt out during the first five seconds.
6. Hold through entry and release after the bidding phase begins.
7. Check the winner and token count on both phones and the TV.
8. Lock a phone or drop Wi-Fi, reconnect and resume the same seat.
9. Complete a match and verify the Piece, elimination, and exported replay.
10. Check both themes and play one round with no Internet uplink.

## Local verification on 2026-11-28

- Five concurrent rooms each finished 19 rounds with 16 players, 8 spectators, and 4 TVs connected. With accelerated round timings on Windows loopback, private acknowledgements measured 170 ms p95 over 3,040 actions. Public results arrived 94 ms p95 after their scheduled release over 2,660 views. Worker publication took at most 80 ms from scheduled settlement. The largest stored SQLite snapshot and action log totaled 44,810 bytes of JSON payload.
- The production client used 118 KB of gzipped JavaScript across both chunks. Five cold loads at a 360 px viewport opened the rules dialog within 977 ms with 4× CPU throttling, a 20 ms emulated round trip, and 10 Mbps throughput.
- The browser smoke test covered Chromium, Firefox, and WebKit at 360 px with external requests blocked. The English and Hungarian videos played and supported seeking. The Chromium keyboard check covered room creation, the rules gate, invite dialog focus restoration, and holding and releasing a bid. Axe reported zero violations in the sampled home, rules, and lobby screens. App touch targets measured at least 44×44 px on those screens. The active timer sampled 60 fps in the reduced-motion run.
- A browser clock five minutes fast still displayed the correct five-second entry countdown. The same seat reconnected 344 ms after the isolated Vite server became available following a restart.
- The English and Hungarian catalogs have 121 matching keys and placeholder sets. The captioned videos run 42.25 and 46 seconds respectively. Both use the written rules as the text alternative.
- Two authenticated MCP test clients used the Worker handler to finish a 19-round auction in workerd. The test used a local signing key for the Access assertion and confirmed the unsigned request returned 401. The local quality gate and Wrangler deployment dry run passed.
- With the attributed English clips bundled, the first audio started in 43–156 ms in desktop lab runs across Chrome, Firefox, and WebKit. Play, Pause, Mute, and the remembered volume worked in all three engines. The updated controls and footer fit at 360 px.

## Live verification on 2026-11-28

- The public site and its JavaScript loaded successfully. Chromium showed approximately 112 KB of encoded JavaScript on initial load. Chrome, Firefox, and WebKit played the captioned walkthrough and switched between Play and Pause. Sampled widths from 360 px to 1920 px had no horizontal overflow or Time Bank overlap. On the deployed layout the icon-only button sat near the bottom of the 806×621 viewport and required scrolling at 360×780. The sampled phone controls measured at least 44×44 px.
- Help offered the English rules video and written rules in English and Hungarian. In Chrome the dialog dismissed via Escape, Close, and click outside. The sampled English home and Help screens had zero automated axe violations.
- Production serves the captioned walkthrough without audio. The build under audit has no narration MP3s, so the walkthrough has no mute or volume controls. The ten English clips in the local preview each meet the 250 KB size limit. The follow-up build adds these clips with noncommercial attribution documented in `NARRATION.md`. Production deployment and real-phone audio startup timing remain pending under NFR-PERF-5.
- A normal-speed live auction completed all 19 rounds with two browser players, a spectator, and a paired TV view. Across 174 WebSocket views, exact balances and bid amounts stayed hidden during play. All four views received the same final balances and standings. A guest recovered the same seat and action sequence after reloading in 294 ms. The host's completed replay reproduced the same history and standings from 50 logged actions and omitted player names. The host could export only after the auction, and guest and anonymous requests were denied.
- Anonymous initialization of `/mcp` returned 401 with an OAuth challenge, and its advertised resource metadata returned 200. Cloudflare Access uses the same identity provider and allow rules as Stocks. Production `/api/health` returned 404, as required for the local-only endpoint.
- The live page includes a Cloudflare Web Analytics beacon from `static.cloudflareinsights.com`. This fails the analytics-free requirement in NFR-SEC-6 and the same-origin requirement in NFR-LIC-5.

## Release verification pending

- Repeat startup, latency, and rendering measurements on real phones and Wi-Fi. Check TV readability, complete the device smoke test including offline LAN play and first-time player comprehension, and finish the supported browser version matrix and manual accessibility review.
- Obtain native-speaker sign-off for Hungarian and measure English narration startup on a phone after release.
- Complete an authenticated production MCP auction and measure tool-call latency.
