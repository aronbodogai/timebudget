# Time Budget design system

Time Budget is a phone-first time auction. The interface borrows the visual language of a stopwatch with tabular digits, fine tick marks, and restrained amber highlights. Use locally available system fonts.

## Tokens

| Role | Dark | Light |
| --- | --- | --- |
| Canvas | `#10121a` | `#f1f0f7` |
| Surface | `#191c27` | `#ffffff` |
| Inset | `#12141e` | `#f7f6fc` |
| Raised | `#242838` | `#e9e8f3` |
| Border | `#34394c` | `#c7c6d6` |
| Primary text | `#f3f3fa` | `#1b1d2b` |
| Secondary text | `#b8bcd0` | `#55596c` |
| Interactive indigo | `#a9a9ff` | `#4b42bd` |
| Timer and result amber | `#ffc478` | `#8c4d09` |
| Connected mint | `#96e0c0` | `#135f45` |

Define the tokens on `:root`. Start with the device’s color preference and persist a local override. Use 10, 16, and 24 px corner radii for controls, panels, and full sections.

## Screens

- The home screen presents the premise, auction limits, and create or join form. The desktop layout places a stopwatch illustration beside the form. On phones it places the form first.
- The landing Time Bank and How to play dialog share a stopwatch walkthrough with ten unnumbered progress marks. Highlight the current section and start its narration when selected. Animate the dial sweep and caption changes during playback, respecting reduced motion. Place the written rules in an expandable panel below the walkthrough.
- The creation form lets the host choose to play or observe. An observer host manages the room and watches the auction without a player seat. The lobby centers the room code and shows the round count and starting bank. The host can edit both settings, reveal an invite link and QR code, pair a TV, add bots, and start. A roster follows on a phone and sits beside the lobby on larger screens.
- Each browser chooses its interface language in the site header. Use the saved browser preference or the device language across the lobby, game, and TV screens.
- The `/tv` entry screen shows a QR code for the host to scan and a form for entering the room code and the host's six-digit pairing code. The phone confirms the room code before approving.
- The auction shows round progress, the wait for all funded players to hold, and the entry countdown. The hold control uses green `#165638` when funded, red `#8a263b` while held, and gray `#3a3f4d` when empty, with white labels and no native touch highlight. Keep the hold action reachable by touch, Space, or Enter. Observers can join with the room code and see each player's remaining time as of the last result. A paired TV shows the phase and token standings.
- A result displays the round winner or a tie and whether the player placed a bid. The final screen leads with the overall winner and elimination. On desktop, place the chronological round results beside ranked standings. Stack the standings above the round results on phones. Show ties and rounds without a bid, and give players with equal tokens and remaining time the same rank.
- Put the spending heatmap below the final outcome. Use player rows and round columns, with exact durations in the cells, totals at the end of rows, and stronger amber for longer bids. Keep player names and column headings visible when the heatmap scrolls.
- Keep screens usable at 360 px. Enlarge scores for TV mode. Use text to identify phase, connection, and winner. Respect reduced motion and keep controls at least 44 px tall.
