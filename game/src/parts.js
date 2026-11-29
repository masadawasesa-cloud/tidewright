'use strict';
/*
 * parts.js — TIDEWRIGHT tools, materials and the blueprint model.
 *
 * A blueprint is plain data: parts (kind + pose) and links (connector
 * type + the two body keys + local anchors). buildWorld turns a blueprint
 * into live Planck bodies through the physics core, and the same data
 * serializes to JSON for local save / export — Reset Build is a rebuild
 * from this data, which is why it restores a design exactly.
 *
 * Body keys: player parts are 'p1', 'p2', ...; contract statics keep the
 * ids the contract gave them ('postR', 'ledge', ...). The crate is 'crate'.
 */

(function (global) {
  // The eight tools. Part tools place a body; connector tools join two
  // bodies. Numbers are tuned against the physics gate: a normal crate
  // weighs ~17 N hanging, the winch is rated 75 N, a heavy crate is ~80 N
  // dry and ~72 N with the tide under it.
  const TOOLS = {
    timber: { type: 'part', label: 'Timber', w: 1.8, h: 0.18, density: 0.55, friction: 0.7, floats: true, cost: 1 },
    steel:  { type: 'part', label: 'Steel', w: 1.8, h: 0.15, density: 2.6, friction: 0.5, floats: false, cost: 2 },
    float:  { type: 'part', label: 'Float', w: 1.2, h: 0.5, density: 0.16, friction: 0.8, floats: true, cost: 2 },
    ballast:{ type: 'part', label: 'Ballast', w: 0.55, h: 0.55, density: 3.4, friction: 0.9, floats: false, cost: 1 },
    bolt:   { type: 'link', label: 'Bolt', cost: 1, maxForce: 130, breakTicks: 8 },
    hinge:  { type: 'link', label: 'Hinge', cost: 1 },
    cable:  { type: 'link', label: 'Cable', cost: 1, slack: 1.05 },
    winch:  { type: 'link', label: 'Winch', cost: 3, minLength: 0.7, rate: 0.55, maxForce: 75 },
  };
  const PART_KINDS = ['timber', 'steel', 'float', 'ballast'];
  const LINK_KINDS = ['bolt', 'hinge', 'cable', 'winch'];

  const CRATE = { w: 0.7, h: 0.7, density: 3.4, friction: 0.8 };
  const HEAVY_CRATE = { w: 0.8, h: 0.8, density: 12.5, friction: 0.8 };

  function emptyBlueprint() {
    return { parts: [], links: [], nextId: 1 };
  }

  function blueprintCost(bp) {
    let cost = 0;
    for (const p of bp.parts) cost += TOOLS[p.kind].cost;
    for (const l of bp.links) cost += TOOLS[l.kind].cost;
    return cost;
  }

  function cloneBlueprint(bp) {
    return JSON.parse(JSON.stringify(bp));
  }

  // Build a live world from a contract's statics + the player's blueprint.
  // Returns handles the game layer needs: crate body, per-key bodies, and
  // the winch/bolt objects the HUD reports on.
  function buildWorld(P, harbour, contract, bp) {
    const bodies = {};
    for (const s of contract.statics) {
      bodies[s.id] = harbour.addStatic(s.x, s.y, s.hw, s.hh, s.id);
    }
    if (contract.ground !== false) harbour.addGround(-40, 40, contract.floorY);
    const crateSpec = contract.heavy ? HEAVY_CRATE : CRATE;
    const crate = harbour.addPart({
      x: contract.crate.x, y: contract.crate.y,
      w: crateSpec.w, h: crateSpec.h, density: crateSpec.density,
      friction: crateSpec.friction, kind: 'crate', id: 'crate', floats: true,
    });
    bodies.crate = crate;
    for (const p of bp.parts) {
      const t = TOOLS[p.kind];
      bodies[p.id] = harbour.addPart({
        x: p.x, y: p.y, angle: p.angle || 0,
        w: t.w, h: t.h, density: t.density, friction: t.friction,
        kind: p.kind, id: p.id, floats: t.floats,
      });
    }
    const winches = [], bolts = [], links = [];
    for (const l of bp.links) {
      const A = bodies[l.a], B = bodies[l.b];
      if (!A || !B) continue;
      const rec = { spec: l, bodyA: A, bodyB: B };
      if (l.kind === 'bolt') {
        rec.joint = harbour.addBolt(A, B, { maxForce: TOOLS.bolt.maxForce, breakTicks: TOOLS.bolt.breakTicks });
        bolts.push(rec.joint); rec.bolt = rec.joint;
      } else if (l.kind === 'hinge') {
        rec.joint = harbour.addHinge(A, B, l.pivot, {});
      } else if (l.kind === 'cable') {
        const wp = (body, local) => {
          const p = body.getPosition(), a = body.getAngle();
          const c = Math.cos(a), s = Math.sin(a);
          return { x: p.x + c * local.x - s * local.y, y: p.y + s * local.x + c * local.y };
        };
        const a = wp(A, l.aLocal), b = wp(B, l.bLocal);
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        rec.joint = harbour.addCable(A, l.aLocal, B, l.bLocal, Math.max(0.3, d * TOOLS.cable.slack));
      } else if (l.kind === 'winch') {
        rec.winch = harbour.addWinch(A, l.aLocal, B, l.bLocal, {
          minLength: TOOLS.winch.minLength, rate: TOOLS.winch.rate, maxForce: TOOLS.winch.maxForce,
        });
        rec.joint = rec.winch.joint;
        winches.push(rec.winch);
      }
      links.push(rec);
    }
    return { bodies, crate, winches, bolts, links };
  }

  const api = { TOOLS, PART_KINDS, LINK_KINDS, CRATE, HEAVY_CRATE, emptyBlueprint, blueprintCost, cloneBlueprint, buildWorld };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.TIDEWRIGHT_PARTS = api;
})(typeof window !== 'undefined' ? window : globalThis);
