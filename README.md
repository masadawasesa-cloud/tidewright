[![Competition](https://make.fun/badge/best-physics-sandbox-game-20261129-0300.svg)](https://make.fun/c/best-physics-sandbox-game-20261129-0300?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)
[![Rank](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/masadawasesa-cloud/tidewright/rank.svg)](https://make.fun/c/best-physics-sandbox-game-20261129-0300/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)
[![Reward](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/masadawasesa-cloud/tidewright/reward.svg)](https://make.fun/c/best-physics-sandbox-game-20261129-0300?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)

# TIDEWRIGHT

**The tide is the engine — build the machine that lets it work.**

A physics sandbox set in a working harbour basin. You do not power the
machine; the tide does. Rising water lifts pontoon decks, tensions
cables, lightens loads until a small winch can move them. Build frozen
on the slipway from eight tools — Timber, Steel, Float, Ballast, and the
Bolt, Hinge, Cable and Winch connectors — then run the tide and work
the winches live to land a sealed crate in the delivery zone and hold
it there, slow, for two full seconds.

## Play it

```
node serve.ts
```

then open http://localhost:8080. No build step, no network: the game
is plain static files in `game/`, with the Planck.js physics engine
vendored beside it.

## The three contracts

1. **Tide Lift** — float the crate into the delivery pocket on the
   flood. The flood runs stronger than the ebb, so a raft that rides
   the whole tide travels.
2. **Cable Crossing** — the ebb runs against you the whole tide. Drift
   alone loses; rig the winch from the far post and haul the crate
   across, then hold it in the pocket.
3. **Heavy Reach** — a crate too heavy for the winch while it sits dry
   on its rock. Buoyancy counts toward the winch's 75 N rating, so the
   tide has to be under the load before the drum can pull. Land it on
   the stone ledge and leave it there as the water falls.

Plus **Free Harbour**: no contract, no clock — build, break, save and
export your blueprints as JSON.

## How it works

- **Physics** — Planck.js (Box2D) at a fixed 60 steps/second, with a
  harbour layer written for this game: buoyancy from each fixture's
  submerged polygon area applied at its centroid, drag relative to the
  moving water (which is what makes the tidal current carry floating
  work), tension-only rope cables, bolts that break only under
  *sustained* overload, and a winch whose motor is rated on the
  hanging load — gravity minus buoyancy, along the cable.
- **Reset is exact** — a design is plain data (parts + links). Running,
  resetting and undoing all rebuild the world from that data, so Reset
  Build restores your blueprint to the centimetre, never a tidied
  version of the wreckage.
- **Diagnosis, not decoration** — floats show their draft at the
  waterline, bolts change colour as their reaction force climbs
  toward the breaking budget, a stalled winch says so, and the tide
  gauge carries the delivery band next to the water level.

Every contract in this entry was first completed by a scripted
reference rig running the same physics headless (`tests/`), and the
physics core has its own acceptance suite: a float that settles at
exactly its density ratio, a deck that deepens its draft under load,
a cable that pulls but never pushes, a winch that stalls honestly.

## Layout

- `main.ts` — the hand-in program: copies `game/` and `screenshots/`
  to the output directory and writes `dossier.json`.
- `game/` — the game itself: `index.html`, one file per job in
  `game/src/` (physics, parts, contracts, editor, renderer, audio,
  main), engine in `game/vendor/`.
- `tests/` — the physics acceptance gate and the contract
  completability gate, both runnable headless with Node.
- `screenshots/` — four frames from the game's own canvas: a raft
  mid-lift on the flood, a winch rigged in the editor, a bolt letting
  go under an overload it was never rated for, and a delivered
  contract.

## Licence

MIT — see `LICENSE`. Planck.js is vendored under its own MIT licence
(Copyright (c) Erin Catto, Ali Shakiba).
