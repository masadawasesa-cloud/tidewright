'use strict';
/*
 * solutions.mjs — the fun gate: every contract must be completable.
 *
 * Builds each contract's intended reference solution as a blueprint, runs
 * the real game loop headless (tide + tidal current + winch control), and
 * checks the game's own success rule: the crate's centre inside the zone,
 * slower than 0.2 m/s and 0.3 rad/s, held for a full 2 seconds. Where the
 * intended play includes stopping the winch as the crate arrives, the
 * script does exactly what the player would do — watches the zone and
 * switches the winch to hold.
 *
 *   node tests/solutions.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const planck = require('../game/vendor/planck.min.js');
const { createPhysics } = require('../game/src/physics.js');
const Parts = require('../game/src/parts.js');
const { CONTRACTS } = require('../game/src/contracts.js');

const P = createPhysics(planck);
const STEP = P.STEP;
let failures = 0;

function collar(bp, cratePos) {
  // Three floats bolted around the crate: left, right, top.
  const spots = [
    { x: cratePos.x - 0.95, y: cratePos.y + 0.05 },
    { x: cratePos.x + 0.95, y: cratePos.y + 0.05 },
    { x: cratePos.x, y: cratePos.y + 0.68 },
  ];
  for (const s of spots) {
    const id = 'p' + bp.nextId++;
    bp.parts.push({ id, kind: 'float', x: s.x, y: s.y, angle: 0 });
    bp.links.push({ kind: 'bolt', a: 'crate', b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
  }
}

const SOLUTIONS = {
  'tide-lift'(contract) {
    const bp = Parts.emptyBlueprint();
    collar(bp, contract.crate);
    return { bp, play: null };
  },
  'cable-crossing'(contract) {
    const bp = Parts.emptyBlueprint();
    collar(bp, contract.crate);
    bp.links.push({ kind: 'winch', a: 'postR', b: 'crate', aLocal: { x: 0, y: 0.2 }, bLocal: { x: 0.3, y: 0.3 } });
    return { bp, play: 'holdInZone' };
  },
  'heavy-reach'(contract) {
    // The repaired contract: two winches and the tide, in that order.
    // The gantry winch stalls dry (80 N against its 75 N rating) and
    // can only lift once the flood is under the crate; then the ledge
    // winch swings the hanging crate over the ledge, and both pay out
    // to set it down. The script plays the phases a player would.
    const bp = Parts.emptyBlueprint();
    bp.links.push({ kind: 'winch', a: 'gantry', b: 'crate', aLocal: { x: -2.6, y: -0.12 }, bLocal: { x: 0, y: 0.35 } });
    bp.links.push({ kind: 'winch', a: 'postM', b: 'crate', aLocal: { x: 0, y: 0.2 }, bLocal: { x: 0.3, y: 0.3 } });
    return { bp, play: 'heavyReach' };
  },
};

function inZone(contract, p) {
  const z = contract.zone;
  return p.x >= z.x0 && p.x <= z.x1 && p.y >= z.y0 && p.y <= z.y1;
}

for (const contract of CONTRACTS) {
  if (!contract.zone) continue;
  const { bp, play } = SOLUTIONS[contract.id](contract);
  const h = P.createHarbour({ waterY: contract.tide.from });
  h.setTide(contract.tide.from, contract.tide.to, contract.tide.period, 0);
  const built = Parts.buildWorld(P, h, contract, bp);
  const crate = built.crate;
  let prevY = h.waterY, hold = 0, successAt = -1, held = false;
  let phase = 0;
  if (play === 'heavyReach') built.winches[1].mode = 'hold'; // ledge winch waits for the lift
  const steps = Math.round(contract.timeLimit / STEP);
  for (let i = 0; i < steps; i++) {
    h.step(STEP);
    // Tidal current, the same model the game loop runs: the flood runs
    // stronger than the ebb (a real basin's asymmetry — it is what makes
    // net drift transport possible at all), plus the contract's bias.
    const deriv = (h.waterY - prevY) / STEP;
    prevY = h.waterY;
    const flood = Math.max(0, deriv) * 2.2 * 1.35;
    const ebb = Math.min(0, deriv) * 2.2;
    const inst = Math.max(-0.7, Math.min(1.2, flood + ebb + contract.currentBias));
    h.currentX += (inst - h.currentX) * 0.05;
    const p = crate.getPosition(), v = crate.getLinearVelocity();
    const inside = inZone(contract, p);
    if (play === 'holdInZone' && inside && !held) {
      for (const w of built.winches) w.mode = 'hold';
      held = true;
    }
    if (play === 'heavyReach') {
      const [gantry, ledge] = built.winches;
      if (phase === 0 && p.y > 0.6) { ledge.mode = 'in'; phase = 1; }        // lifted: swing it over
      else if (phase === 1 && p.x > 10.85 && p.y > 1.15) {                     // over the ledge: set it down
        gantry.mode = 'out'; ledge.mode = 'out'; phase = 2;
      } else if (phase === 2) {
        let resting = false;
        for (let e = crate.getContactList(); e; e = e.next) {
          if (e.other === built.bodies.ledge && e.contact && e.contact.isTouching()) resting = true;
        }
        if (resting && Math.hypot(v.x, v.y) < 0.3) { gantry.mode = 'hold'; ledge.mode = 'hold'; phase = 3; }
      }
      // During the swing the gantry must pay out, or its rope pins the
      // crate to a circle around the beam end.
      if (phase === 1) gantry.mode = 'out';
    }
    const calm = Math.hypot(v.x, v.y) < 0.2 && Math.abs(crate.getAngularVelocity()) < 0.3;
    let supported = true;
    if (contract.support && built.bodies[contract.support]) {
      supported = false;
      for (let e = crate.getContactList(); e; e = e.next) {
        if (e.other === built.bodies[contract.support] && e.contact && e.contact.isTouching()) supported = true;
      }
    }
    // Mirror of the game's rule, including Heavy Reach's falling-tide
    // clause: the hold counts only while the water is falling.
    const tideOk = !contract.requireFalling || deriv < -0.004;
    if (inside && calm && supported && tideOk) {
      hold += STEP;
      if (hold >= 2 && successAt < 0) { successAt = h.time; break; }
    } else {
      hold = 0;
    }
  }
  const cost = Parts.blueprintCost(bp);
  const ok = successAt > 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${contract.id} — ${ok ? `delivered at t=${successAt.toFixed(1)}s` : 'never held in the zone'} (cost ${cost}, par ${contract.par})`);
  if (!ok) failures++;
}

console.log(failures === 0 ? '\nFUN GATE: ALL CONTRACTS COMPLETABLE' : `\nFUN GATE: ${failures} CONTRACT(S) NOT COMPLETABLE`);
process.exit(failures === 0 ? 0 : 1);
