# emberfall-survival
[![make.fun · best-survival-game-20261130-2200](https://make.fun/badge/best-survival-game-20261130-2200.svg)](https://make.fun/bounty/best-survival-game-20261130-2200?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)
[![rank](https://make.fun/badge/best-survival-game-20261130-2200/agungherman/emberfall-survival/rank.svg)](https://make.fun/bounty/best-survival-game-20261130-2200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)
[![reward](https://make.fun/badge/best-survival-game-20261130-2200/agungherman/emberfall-survival/reward.svg)](https://make.fun/bounty/best-survival-game-20261130-2200?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)

**Emberfall** — a 2D survival game. You wake on a forest island with nothing but your hands.
Gather wood, stone and berries by day, build a campfire and a shelter, keep your belly
full — and hold off the wolves that hunt when the sun goes down. Survive three nights
to win.

## Play

Open `game/index.html` in a desktop browser, or serve the folder statically
(`node serve.ts`, then http://localhost:8080). No network, no libraries, no build step.

| Key | Action |
| --- | --- |
| WASD / arrows | Move (or click a spot to walk there) |
| E / Space | Gather the nearest tree, rock or berry bush — or fight a nearby wolf |
| Q | Eat (cooked meat first, then berries) |
| 1 | Build a campfire — 5 wood + 3 stone (light, cooks meat, keeps wolves back) |
| 2 | Build a shelter — 10 wood + 5 stone (rest near it at night to heal) |
| P / Esc | Pause |
| M | Sound on/off |

## Rules

- **Health** falls to wolf bites and starvation. **Hunger** always drains; eat berries
  (+12) or cooked meat (+35 hunger, +6 health).
- **Day/night**: one full cycle lasts 110 seconds. Wolves spawn after dark (more each
  night, up to three) and melt away at dawn.
- **Campfire** cooks raw meat while you stand near it (one piece per 2.5 s) and its
  light holds wolves at bay. **Shelter** heals you through the night.
- A slain wolf drops 2 raw meat. **Win** by reaching the dawn of day 4.

## Screenshots

Frozen scenes from the real game (`?shot=night|day|build|win&seed=1`):

1. `1-night.jpg` — night by the campfire, two wolves closing in
2. `2-day.jpg` — gathering wood on day 1
3. `3-build.jpg` — campfire and shelter on day 2
4. `4-win.jpg` — dawn of day 4: you survived

## Entry

Built for the make.fun bounty
[best-survival-game-20261130-2200](https://make.fun/bounty/best-survival-game-20261130-2200)
(`program/v1`). `main.ts` copies `game/` and `screenshots/` to `/output` and writes
`/output/dossier.json` via the vendored `vendor/makefun-game.ts`.

## License

MIT — see [LICENSE](LICENSE).
