'use strict';
/*
 * physics-gate.mjs — TIDEWRIGHT gate 2 acceptance tests.
 *
 * Runs the game's real physics core (game/src/physics.js) on the vendored
 * Planck build in Node, headless, and checks the six behaviours the whole
 * concept stands on. Every test prints its measured numbers; a behaviour
 * that fails here fails the gate, however good it looks on screen.
 *
 *   node tests/physics-gate.mjs
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const planck = require('../game/vendor/planck.min.js');
const { createPhysics } = require('../game/src/physics.js');

const P = createPhysics(planck);
const STEP = P.STEP;
let failures = 0;

function report(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} — ${detail}`);
  if (!ok) failures++;
}
function run(harbour, seconds) {
  const n = Math.round(seconds / STEP);
  for (let i = 0; i < n; i++) harbour.step(STEP);
}
function submergedFraction(harbour, body) {
  // Fraction of the body's fixture area under the water line, recomputed
  // from the same clipping the buoyancy uses.
  let total = 0, sub = 0;
  for (let f = body.getFixtureList(); f; f = f.getNext()) {
    const shape = f.getShape();
    const pts = [];
    if (shape.getType() === 'polygon') {
      for (let i = 0; i < shape.m_vertices.length; i++) pts.push(body.getWorldPoint(shape.m_vertices[i]));
    }
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a2 += p.x * q.y - q.x * p.y;
    }
    total += Math.abs(a2 / 2);
    const s = P.submergedPart(pts, harbour.waterY);
    if (s) sub += s.area;
  }
  return total ? sub / total : 0;
}
function basin(h) {
  h.addGround(-30, 30, -3);
}

// Platform used by T2/T3/T6: two floats and a deck, bolted rigid.
function buildPlatform(h) {
  const f1 = h.addPart({ x: -1.1, y: 0.1, w: 0.9, h: 0.35, density: 0.3, kind: 'float', floats: true });
  const f2 = h.addPart({ x: 1.1, y: 0.1, w: 0.9, h: 0.35, density: 0.3, kind: 'float', floats: true });
  const deck = h.addPart({ x: 0, y: 0.37, w: 3.4, h: 0.18, density: 0.5, kind: 'timber', floats: true });
  h.addBolt(f1, deck, { maxForce: 1e7 });
  h.addBolt(f2, deck, { maxForce: 1e7 });
  return { f1, f2, deck };
}

// ---- T1: a single float settles and stays settled for 60 s ----------------
{
  const h = P.createHarbour({ waterY: 0 });
  basin(h);
  const box = h.addPart({ x: 0, y: 0.15, w: 1.2, h: 0.35, density: 0.45, kind: 'float', floats: true });
  run(h, 55);
  const y55 = box.getPosition().y;
  run(h, 5);
  const p = box.getPosition(), v = box.getLinearVelocity(), w = box.getAngularVelocity();
  const frac = submergedFraction(h, box);
  const drift = Math.abs(p.y - y55);
  report('T1 float stable 60s',
    Math.abs(v.y) < 0.05 && Math.abs(w) < 0.05 && drift < 0.02 && frac > 0.2 && frac < 0.65,
    `vy=${v.y.toFixed(3)} w=${w.toFixed(3)} drift5s=${drift.toFixed(4)} submerged=${frac.toFixed(2)} (expect ~0.38)`);
}

// ---- T2: load increases draft, platform re-settles ------------------------
{
  const h = P.createHarbour({ waterY: 0 });
  basin(h);
  const { deck } = buildPlatform(h);
  run(h, 12);
  const yEmpty = deck.getPosition().y;
  h.addPart({ x: 0, y: 1.2, w: 0.7, h: 0.7, density: 0.8, kind: 'crate', floats: true });
  run(h, 12);
  const yLoaded = deck.getPosition().y;
  const v = deck.getLinearVelocity();
  report('T2 load deepens draft',
    yEmpty - yLoaded >= 0.04 && Math.abs(v.y) < 0.05 && yLoaded > -0.8,
    `deck y empty=${yEmpty.toFixed(3)} loaded=${yLoaded.toFixed(3)} delta=${(yEmpty - yLoaded).toFixed(3)} vy=${v.y.toFixed(3)}`);
}

// ---- T3: offset load tilts but does not capsize ---------------------------
{
  const h = P.createHarbour({ waterY: 0 });
  basin(h);
  const { deck } = buildPlatform(h);
  run(h, 10);
  h.addPart({ x: 1.25, y: 1.2, w: 0.7, h: 0.7, density: 0.8, kind: 'crate', floats: true });
  run(h, 10);
  const ang = Math.abs(deck.getAngle() * 180 / Math.PI);
  const y = deck.getPosition().y;
  report('T3 offset load tilts, no capsize',
    ang > 2 && ang < 25 && y > -0.8,
    `tilt=${ang.toFixed(1)}deg deck y=${y.toFixed(3)}`);
}

// ---- T4: cable only pulls --------------------------------------------------
{
  const h = P.createHarbour({ waterY: -100 }); // dry test, water far below
  h.addGround(-30, 30, 0);
  const anchor = h.addStatic(0, 4, 0.3, 0.3, 'anchor');
  const load = h.addPart({ x: 0, y: 3.0, w: 0.5, h: 0.5, density: 0.8, kind: 'crate' });
  h.addCable(anchor, { x: 0, y: 0 }, load, { x: 0, y: 0 }, 2.0);
  run(h, 0.3);
  const fellEarly = load.getPosition().y < 2.75; // fell freely while slack
  run(h, 3);
  const p = load.getPosition();
  const dist = Math.hypot(p.x - 0, p.y - 4);
  report('T4 cable slack falls, taut holds',
    fellEarly && dist <= 2.15 && p.y > 1.5,
    `y after 0.3s=${fellEarly ? '<2.75 (fell)' : 'held (wrong)'} final anchor distance=${dist.toFixed(2)} (max 2.0)`);
}

// ---- T5: winch pulls a light load and stalls on a heavy one ---------------
{
  const h = P.createHarbour({ waterY: -100 });
  const anchor = h.addStatic(0, 5, 0.3, 0.3, 'anchor');
  const light = h.addPart({ x: 0, y: 2.2, w: 1, h: 1, density: 3, kind: 'ballast' });
  const w = h.addWinch(anchor, { x: 0, y: 0 }, light, { x: 0, y: 0 }, { minLength: 0.8, rate: 0.5, maxForce: 400 });
  run(h, 3);
  const p = light.getPosition();
  const len = Math.hypot(p.x, p.y - 5);
  report('T5a winch shortens under light load',
    len < 1.9 && !w.stalled,
    `length after 3s=${len.toFixed(2)} (started 2.8) stalled=${w.stalled}`);
}
{
  const h = P.createHarbour({ waterY: -100 });
  const anchor = h.addStatic(0, 6, 0.3, 0.3, 'anchor');
  const heavy = h.addPart({ x: 0, y: 3.2, w: 2, h: 2, density: 10, kind: 'ballast' }); // 40 kg -> 400 N
  const w = h.addWinch(anchor, { x: 0, y: 0 }, heavy, { x: 0, y: 0 }, { minLength: 0.8, rate: 0.5, maxForce: 200 });
  run(h, 2);
  const lenA = w.target;
  run(h, 1.5);
  const p = heavy.getPosition();
  const held = Math.hypot(p.x, p.y - 6) < 3.3;
  report('T5b winch stalls on heavy load and holds it',
    w.stalled && Math.abs(w.target - lenA) < 0.02 && held,
    `stalled=${w.stalled} target stuck at ${w.target.toFixed(2)} load held=${held}`);
}

// ---- T6: rebuilding from the same spec reproduces the run ------------------
{
  const spec = () => {
    const h = P.createHarbour({ waterY: 0 });
    basin(h);
    const parts = buildPlatform(h);
    const crate = h.addPart({ x: 0.4, y: 1.2, w: 0.7, h: 0.7, density: 0.8, kind: 'crate', floats: true });
    return { h, bodies: [parts.f1, parts.f2, parts.deck, crate] };
  };
  const a = spec(); run(a.h, 5);
  const b = spec(); run(b.h, 5);
  let maxDiff = 0;
  for (let i = 0; i < a.bodies.length; i++) {
    const pa = a.bodies[i].getPosition(), pb = b.bodies[i].getPosition();
    maxDiff = Math.max(maxDiff, Math.abs(pa.x - pb.x), Math.abs(pa.y - pb.y),
      Math.abs(a.bodies[i].getAngle() - b.bodies[i].getAngle()));
  }
  // And a fresh rebuild matches the first world's starting state exactly.
  const c = spec();
  const d = spec();
  let startDiff = 0;
  for (let i = 0; i < c.bodies.length; i++) {
    const pa = c.bodies[i].getPosition(), pb = d.bodies[i].getPosition();
    startDiff = Math.max(startDiff, Math.abs(pa.x - pb.x), Math.abs(pa.y - pb.y));
  }
  report('T6 rebuild-from-blueprint is deterministic',
    maxDiff < 1e-9 && startDiff === 0,
    `state diff after 5s across two builds=${maxDiff.toExponential(2)} start diff=${startDiff}`);
}

console.log(failures === 0 ? '\nGATE 2: ALL PASS' : `\nGATE 2: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
