'use strict';
/*
 * adversarial.mjs — regression tests written from the external audit
 * of the first submitted build (2026-11-29). Each test is one audit
 * finding, stated as physics/data behaviour the audit measured failing:
 *
 *   A1 (F01) bolt link records: rec.joint is the Planck joint, so the
 *      editor's erase path and the strain renderer can call joint
 *      methods without throwing; rec.bolt is the controller.
 *   A2 (F04) the winch rating does not depend on which end was clicked
 *      first: a heavy dry load stalls the drum in both orientations.
 *   A3 (F05) a slack winch cable pushes nothing: a load placed closer
 *      than the target length stays closer.
 *   A4 (F06) Heavy Reach cannot be delivered with the tide frozen low:
 *      the reference rig, played the same way, never settles the crate.
 *   A5 (F08) blueprint validation rejects what the audit fed the
 *      importer (bad kinds, duplicate ids, dangling endpoints, NaN)
 *      and normalises a missing nextId instead of minting 'pNaN'.
 *   A6 (F04) the rating counts the whole assembly: floats bolted to a
 *      heavy crate make a stalled dry winch reel once all is submerged.
 *
 *   node tests/adversarial.mjs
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
function report(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`);
  if (!ok) failures++;
}
function run(h, seconds) {
  const n = Math.round(seconds / STEP);
  for (let i = 0; i < n; i++) h.step(STEP);
}

// ---- A1: bolt record contract ----------------------------------------------
{
  const contract = { statics: [], ground: false, crate: { x: 0, y: 0 }, heavy: false };
  const bp = Parts.emptyBlueprint();
  bp.parts.push({ id: 'p1', kind: 'float', x: 0.95, y: 0.05, angle: 0 });
  bp.links.push({ kind: 'bolt', a: 'crate', b: 'p1', aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
  const h = P.createHarbour({ waterY: -100 });
  const built = Parts.buildWorld(P, h, contract, bp);
  const rec = built.links[0];
  let threw = '';
  try {
    rec.joint.getAnchorA(); rec.joint.getAnchorB(); rec.joint.getReactionForce(60);
  } catch (e) { threw = String(e && e.message || e); }
  report('A1 bolt record: joint methods callable, controller separate',
    !threw && rec.bolt && rec.bolt.joint === rec.joint && rec.bolt.broken === false && built.bolts[0] === rec.bolt,
    threw ? `threw: ${threw}` : 'getAnchorA/getReactionForce ok; rec.bolt.broken=false');
}

// ---- A2: winch rating is endpoint-symmetric ---------------------------------
function stallRun(swap) {
  const h = P.createHarbour({ waterY: -100 });
  const anchor = h.addStatic(0, 6, 0.3, 0.3, 'anchor');
  const heavy = h.addPart({ x: 0, y: 3.2, w: 2, h: 2, density: 10, kind: 'ballast' }); // 400 N
  const w = swap
    ? h.addWinch(heavy, { x: 0, y: 0 }, anchor, { x: 0, y: 0 }, { minLength: 0.8, rate: 0.5, maxForce: 200 })
    : h.addWinch(anchor, { x: 0, y: 0 }, heavy, { x: 0, y: 0 }, { minLength: 0.8, rate: 0.5, maxForce: 200 });
  run(h, 3);
  return w;
}
{
  const a = stallRun(false), b = stallRun(true);
  report('A2 winch stalls on a heavy load in BOTH endpoint orders',
    a.stalled && b.stalled && a.target > 2.7 && b.target > 2.7,
    `anchor-first: stalled=${a.stalled} target=${a.target.toFixed(2)} | load-first: stalled=${b.stalled} target=${b.target.toFixed(2)} (start 2.8)`);
}

// ---- A3: slack winch pushes nothing ------------------------------------------
{
  const h = P.createHarbour({ waterY: -100 });
  h.world.setGravity(new planck.Vec2(0, 0));
  const anchor = h.addStatic(0, 2, 0.3, 0.3, 'anchor');
  const load = h.addPart({ x: 0, y: 0, w: 0.5, h: 0.5, density: 0.8, kind: 'crate' });
  const w = h.addWinch(anchor, { x: 0, y: 0 }, load, { x: 0, y: 0 }, { minLength: 0.5, rate: 0.5, maxForce: 400 });
  w.mode = 'hold';
  load.setTransform(new planck.Vec2(0, 1), 0); // span compressed to 1 m, target is 2 m
  run(h, 2);
  const p = load.getPosition();
  const dist = Math.hypot(p.x, p.y - 2);
  report('A3 winch never pushes a slack load back out',
    dist < 1.15,
    `span after 2s at zero-g = ${dist.toFixed(2)} m (placed 1.0, target 2.0)`);
}

// ---- A4: Heavy Reach with the tide frozen low --------------------------------
{
  const contract = CONTRACTS.find(c => c.id === 'heavy-reach');
  const bp = Parts.emptyBlueprint();
  bp.links.push({ kind: 'winch', a: 'gantry', b: 'crate', aLocal: { x: -2.6, y: -0.12 }, bLocal: { x: 0, y: 0.35 } });
  bp.links.push({ kind: 'winch', a: 'postM', b: 'crate', aLocal: { x: 0, y: 0.2 }, bLocal: { x: 0.3, y: 0.3 } });
  const h = P.createHarbour({ waterY: contract.tide.from });
  h.setWaterY(-3.0); // frozen at low water: no flood, no buoyancy, no current
  const built = Parts.buildWorld(P, h, contract, bp);
  const crate = built.crate;
  built.winches[1].mode = 'hold';
  let phase = 0, hold = 0, delivered = false;
  const steps = Math.round(contract.timeLimit / STEP);
  for (let i = 0; i < steps; i++) {
    h.step(STEP);
    const p = crate.getPosition(), v = crate.getLinearVelocity();
    const [gantry, ledge] = built.winches;
    if (phase === 0 && p.y > 0.6) { ledge.mode = 'in'; phase = 1; }
    else if (phase === 1 && p.x > 10.85 && p.y > 1.15) { gantry.mode = 'out'; ledge.mode = 'out'; phase = 2; }
    if (phase === 1) gantry.mode = 'out';
    const inside = p.x >= contract.zone.x0 && p.x <= contract.zone.x1 && p.y >= contract.zone.y0 && p.y <= contract.zone.y1;
    const calm = Math.hypot(v.x, v.y) < 0.2 && Math.abs(crate.getAngularVelocity()) < 0.3;
    let supported = false;
    for (let e = crate.getContactList(); e; e = e.next) {
      if (e.other === built.bodies.ledge && e.contact && e.contact.isTouching()) supported = true;
    }
    if (inside && calm && supported) { hold += STEP; if (hold >= 2) { delivered = true; break; } }
    else hold = 0;
  }
  const p = crate.getPosition();
  report('A4 Heavy Reach with tide frozen low is NOT delivered',
    !delivered,
    `delivered=${delivered}; crate ended at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}), gantry winch stalled=${built.winches[0].stalled}`);
}

// ---- A5: blueprint validation --------------------------------------------------
{
  const extra = ['postR', 'ledge'];
  const bad1 = Parts.validateBlueprint({ parts: [{ id: 'p1', kind: 'INVALID', x: 0, y: 0 }], links: [] }, extra);
  const bad2 = Parts.validateBlueprint({ parts: [
    { id: 'p1', kind: 'float', x: 0, y: 0 }, { id: 'p1', kind: 'float', x: 1, y: 0 }], links: [] }, extra);
  const bad3 = Parts.validateBlueprint({ parts: [], links: [
    { kind: 'winch', a: 'postR', b: 'ghost', aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } }] }, extra);
  const bad4 = Parts.validateBlueprint({ parts: [{ id: 'p1', kind: 'float', x: NaN, y: 0 }], links: [] }, extra);
  const empty = Parts.validateBlueprint({ parts: [], links: [] }, extra);
  const noNext = Parts.validateBlueprint({ parts: [{ id: 'p7', kind: 'timber', x: 0, y: 0, angle: 0 }], links: [] }, extra);
  report('A5 validation rejects bad data, normalises nextId',
    bad1 === null && bad2 === null && bad3 === null && bad4 === null &&
    empty !== null && empty.nextId === 1 && noNext !== null && noNext.nextId === 8,
    `bad kind/dup/dangling/NaN all null: ${[bad1, bad2, bad3, bad4].every(x => x === null)}; empty nextId=${empty && empty.nextId}; after p7 nextId=${noNext && noNext.nextId}`);
}

// ---- A6: the rating counts the bolted assembly ---------------------------------
function assemblyRun(waterY, seconds) {
  const contract = { statics: [{ id: 'top', x: 0, y: 6, hw: 0.3, hh: 0.3 }], ground: false, crate: { x: 0, y: -1 }, heavy: true };
  const bp = Parts.emptyBlueprint();
  const spots = [
    { x: -0.95, y: -0.95 }, { x: 0.95, y: -0.95 }, { x: 0, y: -0.32 },
  ];
  for (const s of spots) {
    const id = 'p' + bp.nextId++;
    bp.parts.push({ id, kind: 'float', x: s.x, y: s.y, angle: 0 });
    bp.links.push({ kind: 'bolt', a: 'crate', b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
  }
  bp.links.push({ kind: 'winch', a: 'top', b: 'crate', aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0.4 } });
  const h = P.createHarbour({ waterY });
  const built = Parts.buildWorld(P, h, contract, bp);
  const w = built.winches[0];
  const start = w.target;
  run(h, seconds);
  return { w, start, crateY: built.crate.getPosition().y };
}
{
  const dry = assemblyRun(-100, 2);
  // Judge the wet winch while the assembly is still fully submerged
  // (0.6 s in): once the lift carries it out of the water the buoyancy
  // goes away and an honest winch stalls again — that is the mechanic,
  // not a failure.
  const wet = assemblyRun(0, 0.6);
  const wetLong = assemblyRun(0, 3);
  report('A6 assembly load: dry stalls, submerged (floats counted) reels',
    dry.w.stalled && !wet.w.stalled && wet.start - wet.w.target > 0.25 && wetLong.crateY > -0.2,
    `dry: stalled=${dry.w.stalled} | submerged 0.6s: stalled=${wet.w.stalled}, reeled ${(wet.start - wet.w.target).toFixed(2)} m | crate rose to y=${wetLong.crateY.toFixed(2)} in 3s`);
}

console.log(failures === 0 ? '\nADVERSARIAL: ALL PASS' : `\nADVERSARIAL: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
