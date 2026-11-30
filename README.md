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
   on its rock: 80 N against a 75 N drum, and the drum stalls. Rig two
   winches — one from the overhead gantry beam, one from the ledge
   post. Buoyancy counts toward the rating, so only once the flood is
   under the crate can the gantry winch lift it; then swing it over
   the ledge on the second winch and set it down, resting on the
   stone, as the water falls.

Plus **Free Harbour**: no contract, no clock — build, break, save and
export your blueprints as JSON. Free Harbour also hosts the **Pontoon
Test**, a three-step experiment with the harbour's own tools: ride a
hinged pontoon through a tide cycle, load it until the deck drowns,
then fix the design — more flotation where the load sits — and prove
the fix over a full cycle. Your own blueprint is stashed when the
test opens and handed back untouched when it closes.

## How it works

- **Physics** — Planck.js (Box2D) at a fixed 60 steps/second, with a
  harbour layer written for this game: buoyancy from each fixture's
  submerged polygon area applied at its centroid, drag relative to the
  moving water (which is what makes the tidal current carry floating
  work), tension-only rope cables, bolts that break only under
  *sustained* overload, and a winch whose motor is rated on the
  hanging load of the whole assembly jointed to its load end —
  gravity minus buoyancy, along the cable. The rating counts
  everything bolted to the load, never depends on which end was
  clicked first, and the cable is worked one-sidedly: a slack winch
  pulls nothing and pushes nothing.
- **Reset is exact** — a design is plain data (parts + links). Running,
  resetting and undoing all rebuild the world from that data, so Reset
  Build restores your blueprint to the centimetre, never a tidied
  version of the wreckage.
- **Diagnosis, not decoration** — floats show their draft at the
  waterline, bolts change colour as their reaction force climbs
  toward the breaking budget, a stalled winch says so, and the tide
  gauge carries the delivery band next to the water level.
- **A camera that follows the work** — +/− zooms the view; zoomed
  in, the camera eases after the crate so the machine stays the
  subject. « CONTRACTS returns to the contract cards at any time,
  and Help is a modal panel: while it is up, nothing underneath it
  can be clicked by accident.

Every contract in this entry was first completed by a scripted
reference rig running the same physics headless (`tests/`), and the
physics core has its own acceptance suite: a float that settles at
exactly its density ratio, a deck that deepens its draft under load,
a cable that pulls but never pushes, a winch that stalls honestly.
A third suite (`tests/adversarial.mjs`) holds the regression tests
written from an external audit of the first submitted build: the
winch rating with its endpoints reversed, a slack winch cable under
zero gravity, Heavy Reach attempted with the tide frozen low (it
must fail), and the blueprint importer fed the malformed files the
audit fed it.

## Layout

- `main.ts` — the hand-in program: copies `game/` and `screenshots/`
  to the output directory and writes `dossier.json`.
- `game/` — the game itself: `index.html`, one file per job in
  `game/src/` (physics, parts, contracts, editor, renderer, audio,
  main), engine in `game/vendor/`.
- `tests/` — the physics acceptance gate and the contract
  completability gate, both runnable headless with Node.
- `screenshots/` — four frames from the game's own canvas, taken
  through the game's zoom camera: a five-float raft mid-lift on the
  flood, a collar and hinged arm being rigged in the editor, a bolt
  letting go under an overload it was never rated for, and Heavy
  Reach delivered — the heavy crate resting on the ledge.

## Licence

MIT — see `LICENSE`. Planck.js is vendored under its own MIT licence
(Copyright (c) Erin Catto, Ali Shakiba).
