'use strict';
/*
 * contracts.js — TIDEWRIGHT's three contracts and the free harbour.
 *
 * Each contract is data: the basin dressing (statics the player can also
 * connect to), where the crate starts, the tide it runs on, the delivery
 * zone, and the par cost the stars are judged against. The stories are
 * written so the tide is the engine in the first, the obstacle in the
 * second, and the lifting partner in the third.
 *
 * Basin frame (metres, y up): floor at floorY, quay blocks on both sides
 * with their tops at y = 2.2, open water between x -13.2 and 13.2.
 */

(function (global) {
  const QUAYS = [
    { id: 'quayL', x: -15.4, y: -2.15, hw: 1.8, hh: 4.35 },   // top at 2.2
    { id: 'quayR', x: 15.4, y: -2.15, hw: 1.8, hh: 4.35 },    // top at 2.2
  ];

  const CONTRACTS = [
    {
      id: 'tide-lift',
      name: 'Contract 01 — Tide Lift',
      goal: 'Float the crate into the delivery pocket on the flood tide.',
      hint: 'The flood runs right. Give the crate lift and let the harbour do the carrying.',
      floorY: -6.5,
      statics: QUAYS.concat([
        { id: 'postR', x: 14.2, y: 2.75, hw: 0.16, hh: 0.55 },  // anchor post, right quay
      ]),
      crate: { x: -3, y: -6.1 },
      heavy: false,
      tide: { from: -3.4, to: 0.9, period: 60 },
      currentBias: 0,
      zone: { x0: 7.0, y0: -0.4, x1: 13.1, y1: 1.8 },
      par: 9,
      timeLimit: 170,
    },
    {
      id: 'cable-crossing',
      name: 'Contract 02 — Cable Crossing',
      goal: 'Work the crate across the basin against the ebb.',
      hint: 'The ebb runs left the whole tide. Drift alone loses — rig the winch from the far post.',
      floorY: -6.5,
      statics: QUAYS.concat([
        { id: 'postL', x: -14.2, y: 2.75, hw: 0.16, hh: 0.55 },
        { id: 'postR', x: 14.2, y: 2.75, hw: 0.16, hh: 0.55 },
      ]),
      crate: { x: -8, y: -6.1 },
      heavy: false,
      tide: { from: -2.4, to: -1.0, period: 54 },
      currentBias: -0.35,
      zone: { x0: 9.8, y0: -2.8, x1: 13.1, y1: -0.4 },
      par: 12,
      timeLimit: 170,
    },
    {
      id: 'heavy-reach',
      name: 'Contract 03 — Heavy Reach',
      goal: 'Lift the heavy crate onto the stone ledge and leave it resting there as the tide falls.',
      hint: 'Dry, the crate beats the winch — 80 N against a 75 N drum. Rig from the gantry beam and the ledge post: let the flood get under it, lift, swing it over, set it down.',
      floorY: -6.5,
      statics: QUAYS.concat([
        { id: 'plinth', x: 8.4, y: -4.35, hw: 1.1, hh: 2.15 },   // dry rock, top at -2.2
        { id: 'ledge', x: 11.95, y: -2.55, hw: 1.45, hh: 3.95 }, // stone ledge, top at 1.4
        { id: 'postM', x: 12.2, y: 1.95, hw: 0.16, hh: 0.55 },   // anchor post on the ledge
        { id: 'gantry', x: 10.2, y: 2.72, hw: 3.4, hh: 0.12 },   // overhead beam, underside at 2.6
        { id: 'gpost', x: 13.2, y: 2.0, hw: 0.12, hh: 0.6 },     // beam support, ledge top to beam
      ]),
      crate: { x: 8.4, y: -1.75 },
      heavy: true,
      tide: { from: -3.0, to: 1.9, period: 66 },
      currentBias: 0,
      zone: { x0: 10.8, y0: 1.4, x1: 13.2, y1: 3.4 },
      support: 'ledge',
      requireFalling: true,
      par: 8,
      timeLimit: 200,
    },
    {
      id: 'free-harbour',
      name: 'Free Harbour',
      goal: 'No contract. Build what you like — the tide still runs.',
      hint: 'Save, export and import your blueprints from the panel. Break things honestly.',
      floorY: -6.5,
      statics: QUAYS.concat([
        { id: 'postL', x: -14.2, y: 2.75, hw: 0.16, hh: 0.55 },
        { id: 'postR', x: 14.2, y: 2.75, hw: 0.16, hh: 0.55 },
      ]),
      crate: { x: -3, y: -6.1 },
      heavy: false,
      tide: { from: -3.2, to: 1.2, period: 60 },
      currentBias: 0,
      zone: null,
      par: 0,
      timeLimit: 0,
    },
  ];

  const api = { CONTRACTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.TIDEWRIGHT_CONTRACTS = api;
})(typeof window !== 'undefined' ? window : globalThis);
