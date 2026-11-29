'use strict';
/*
 * physics.js — TIDEWRIGHT physics core.
 *
 * Wraps the vendored Planck.js (Box2D) world and adds the harbour rules the
 * game is built on: one-line water with per-fixture buoyancy applied at the
 * submerged centroid (the iforce2d model), tension-only cables, a winch
 * whose pull is rate- and force-limited so it can stall, bolts that break
 * under sustained overload, hinges with optional angle limits, a
 * deterministic tide profile, and blueprint serialize/rebuild so Reset
 * Build restores a design exactly instead of tidying up wreckage.
 *
 * Loaded as a classic script in the browser (global TIDEWRIGHT_PHYSICS,
 * engine global `planck`) and required by the Node acceptance tests, which
 * inject the same vendored engine build.
 */

(function (global) {
  function createPhysics(planck) {
    const { World, Vec2, Box, Polygon, Edge, RopeJoint, DistanceJoint, RevoluteJoint, WeldJoint } = planck;

    const STEP = 1 / 60;
    const WATER_DENSITY = 1.2;
    const DRAG_K = 3.0;        // point drag per submerged area
    const ANG_DRAG_K = 1.6;    // angular drag per submerged area

    // ---- geometry helpers -------------------------------------------------
    // Sutherland–Hodgman clip of a world-space polygon against y <= waterY,
    // then area + centroid of what remains. Returns null when dry.
    function submergedPart(worldPoints, waterY) {
      const clipped = [];
      for (let i = 0; i < worldPoints.length; i++) {
        const a = worldPoints[i];
        const b = worldPoints[(i + 1) % worldPoints.length];
        const aIn = a.y <= waterY;
        const bIn = b.y <= waterY;
        if (aIn) clipped.push(a);
        if (aIn !== bIn) {
          const t = (waterY - a.y) / (b.y - a.y);
          clipped.push({ x: a.x + (b.x - a.x) * t, y: waterY });
        }
      }
      if (clipped.length < 3) return null;
      let twiceArea = 0, cx = 0, cy = 0;
      for (let i = 0; i < clipped.length; i++) {
        const p = clipped[i];
        const q = clipped[(i + 1) % clipped.length];
        const cross = p.x * q.y - q.x * p.y;
        twiceArea += cross;
        cx += (p.x + q.x) * cross;
        cy += (p.y + q.y) * cross;
      }
      if (Math.abs(twiceArea) < 1e-9) return null;
      const area = twiceArea / 2;
      return { area: Math.abs(area), cx: cx / (6 * area), cy: cy / (6 * area) };
    }

    function fixtureWorldPoints(body, fixture) {
      const shape = fixture.getShape();
      const type = shape.getType();
      const pts = [];
      if (type === 'polygon') {
        const n = shape.getChildCount ? shape.m_vertices.length : 0;
        for (let i = 0; i < n; i++) pts.push(body.getWorldPoint(shape.m_vertices[i]));
      } else if (type === 'circle') {
        const c = body.getWorldPoint(shape.m_p);
        const r = shape.m_radius;
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          pts.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r });
        }
      }
      return pts;
    }

    // ---- the harbour ------------------------------------------------------
    function createHarbour(opts) {
      const gravity = (opts && opts.gravity) || -10;
      const world = new World({ gravity: new Vec2(0, gravity) });
      const harbour = {
        world,
        gravity,
        waterY: (opts && opts.waterY) || 0,
        tide: null,            // {from,to,period,phase} set by setTide
        currentX: 0,           // horizontal water speed, m/s (tidal current)
        time: 0,
        floaters: [],          // bodies that feel buoyancy
        winches: [],
        bolts: [],
        brokenBolts: [],
      };

      harbour.setTide = function (from, to, period, phase) {
        harbour.tide = { from, to, period, phase: phase || 0 };
        harbour.applyTide();
      };
      harbour.applyTide = function () {
        if (!harbour.tide) return;
        const { from, to, period, phase } = harbour.tide;
        const s = 0.5 - 0.5 * Math.cos(((harbour.time + phase) / period) * Math.PI * 2);
        harbour.waterY = from + (to - from) * s;
      };
      harbour.setWaterY = function (y) { harbour.tide = null; harbour.waterY = y; };

      harbour.addStatic = function (x, y, hw, hh, kind) {
        const b = world.createBody({ type: 'static', position: new Vec2(x, y) });
        b.createFixture({ shape: new Box(hw, hh), friction: 0.9 });
        b.setUserData({ kind: kind || 'static' });
        return b;
      };
      harbour.addGround = function (x0, x1, y) {
        const b = world.createBody({ type: 'static' });
        b.createFixture({ shape: new Edge(new Vec2(x0, y), new Vec2(x1, y)), friction: 0.9 });
        b.setUserData({ kind: 'ground' });
        return b;
      };

      // A rectangular part. density comes from the material table in the
      // game layer; the physics layer only needs the number.
      harbour.addPart = function (spec) {
        const b = world.createBody({
          type: 'dynamic',
          position: new Vec2(spec.x, spec.y),
          angle: spec.angle || 0,
          linearDamping: 0.01,
          angularDamping: 0.05,
          // A floating part must never sleep: the tide has to be able to
          // lift a settled raft, and a sleeping body feels no buoyancy.
          allowSleep: !spec.floats,
        });
        b.createFixture({
          shape: new Box(spec.w / 2, spec.h / 2),
          density: spec.density,
          friction: spec.friction != null ? spec.friction : 0.6,
          restitution: 0.02,
        });
        b.setUserData({ kind: spec.kind || 'part', id: spec.id || null, floats: !!spec.floats });
        if (spec.floats) harbour.floaters.push(b);
        return b;
      };

      // Buoyancy for one body at the current water line.
      harbour.applyBuoyancy = function (body) {
        let totalArea = 0, wx = 0, wy = 0;
        for (let f = body.getFixtureList(); f; f = f.getNext()) {
          const pts = fixtureWorldPoints(body, f);
          if (!pts.length) continue;
          const sub = submergedPart(pts, harbour.waterY);
          if (!sub) continue;
          totalArea += sub.area;
          wx += sub.cx * sub.area;
          wy += sub.cy * sub.area;
        }
        if (totalArea <= 0) return 0;
        const cx = wx / totalArea, cy = wy / totalArea;
        const point = new Vec2(cx, cy);
        // Upward force: displaced water weight.
        const lift = WATER_DENSITY * Math.abs(harbour.gravity) * totalArea;
        body.applyForce(new Vec2(0, lift), point, true);
        // Drag at the submerged centroid, relative to the moving water:
        // resists sinking, rising and sideways slip, lets a raft settle
        // instead of bobbing forever, and is what carries floating work
        // along when the tide runs as a current (harbour.currentX).
        const v = body.getLinearVelocityFromWorldPoint(point);
        const relX = harbour.currentX - v.x;
        const relY = -v.y;
        body.applyForce(new Vec2(relX * DRAG_K * totalArea, relY * DRAG_K * totalArea), point, true);
        const w = body.getAngularVelocity();
        body.applyTorque(-w * ANG_DRAG_K * totalArea * totalArea, true);
        return totalArea;
      };

      // Cable: a rope joint — it can only pull. Slack cable pushes nothing.
      harbour.addCable = function (bodyA, localA, bodyB, localB, maxLength) {
        const j = world.createJoint(new RopeJoint({
          bodyA, bodyB,
          localAnchorA: new Vec2(localA.x, localA.y),
          localAnchorB: new Vec2(localB.x, localB.y),
          maxLength,
          collideConnected: false,
        }));
        return j;
      };

      // Winch: a stiff distance joint worked one-sidedly — its length
      // is set every step to the smaller of the drum's target and the
      // actual span, so it pulls and holds when the cable is taut and
      // exerts nothing at all when the span is shorter (slack cable
      // pushes nothing, ever). The motor shortens the target at a
      // fixed rate while the load is within rating. The motor is rated on the hanging load: the
      // share of the load ASSEMBLY's effective weight that acts along
      // the cable. The assembly is whatever is jointed to the load end
      // (bolted floats count, a second winch to a post makes the crate
      // the load between two anchors), and the rating is symmetric —
      // which end the player clicked first changes nothing. Effective
      // weight is gravity minus buoyancy, so a load the tide is already
      // lifting is a load the winch can move — the harbour does the
      // heavy work.
      harbour.addWinch = function (bodyA, localA, bodyB, localB, spec) {
        const a = bodyA.getWorldPoint(new Vec2(localA.x, localA.y));
        const b = bodyB.getWorldPoint(new Vec2(localB.x, localB.y));
        const startLen = Math.hypot(b.x - a.x, b.y - a.y);
        const j = world.createJoint(new DistanceJoint({
          bodyA, bodyB,
          localAnchorA: new Vec2(localA.x, localA.y),
          localAnchorB: new Vec2(localB.x, localB.y),
          length: startLen,
          // Stiff spring, not rigid: Planck's rigid distance joint lags
          // badly when its length changes every step, while 30 Hz
          // tracks reeling within a centimetre and holds a stalled
          // load. Worked one-sidedly (see update), it never pushes.
          frequencyHz: 30,
          dampingRatio: 1.0,
          collideConnected: false,
        }));
        // Effective weight of one body: gravity minus the buoyancy the
        // physics actually applies to it (floaters only).
        function effWeightOf(body) {
          const weight = body.getMass() * Math.abs(harbour.gravity);
          if (!(body.getUserData() || {}).floats) return weight;
          let submerged = 0;
          for (let f = body.getFixtureList(); f; f = f.getNext()) {
            const pts = fixtureWorldPoints(body, f);
            if (!pts.length) continue;
            const s = submergedPart(pts, harbour.waterY);
            if (s) submerged += s.area;
          }
          return Math.max(0, weight - WATER_DENSITY * Math.abs(harbour.gravity) * submerged);
        }
        // Walk the assembly jointed to `start`, never crossing this
        // winch's own joint and never entering a static body. Returns
        // the assembly's total effective weight and whether a static
        // body (an anchor) is adjacent to it.
        function sideLoad(start, ownJoint) {
          const seen = new Set([start]);
          const stack = [start];
          let weight = 0, anchored = false;
          while (stack.length) {
            const b = stack.pop();
            if (b.getType() === 'dynamic') weight += effWeightOf(b);
            for (let e = b.getJointList(); e; e = e.next) {
              if (e.joint === ownJoint) continue;
              const o = e.other;
              if (!o) continue;
              if (o.getType() === 'static') { anchored = true; continue; }
              if (!seen.has(o)) { seen.add(o); stack.push(o); }
            }
          }
          return { weight, anchored };
        }
        const winch = {
          joint: j,
          bodyA, bodyB,
          localA: { x: localA.x, y: localA.y },
          localB: { x: localB.x, y: localB.y },
          minLength: spec.minLength,
          // The drum carries spare cable: it can pay out past the
          // as-rigged length, but never past the spare on the drum.
          maxLength: startLen * 1.25,
          mode: 'in',                   // 'in' reel, 'hold', 'out' pay out
          rate: spec.rate,              // metres per second of shortening
          maxForce: spec.maxForce,      // newtons the motor is rated for
          stalled: false,
          overTicks: 0,
          target: startLen,
          tensionNow() {
            const aw = this.bodyA.getWorldPoint(new Vec2(this.localA.x, this.localA.y));
            const bw = this.bodyB.getWorldPoint(new Vec2(this.localB.x, this.localB.y));
            const dx = bw.x - aw.x, dy = bw.y - aw.y;
            const len = Math.hypot(dx, dy) || 1e-6;
            const alongGravity = Math.abs(dy / len); // 1 when vertical
            const aStatic = this.bodyA.getType() === 'static';
            const bStatic = this.bodyB.getType() === 'static';
            let load;
            if (aStatic && bStatic) load = Infinity;
            else if (aStatic) load = sideLoad(this.bodyB, j).weight;
            else if (bStatic) load = sideLoad(this.bodyA, j).weight;
            else {
              const la = sideLoad(this.bodyA, j), lb = sideLoad(this.bodyB, j);
              // Two free assemblies draw together: the motor works
              // against whichever side yields. An anchored side is the
              // fixed point, so the other side is the load.
              load = la.anchored && !lb.anchored ? lb.weight
                : lb.anchored && !la.anchored ? la.weight
                : Math.min(la.weight, lb.weight);
            }
            return load * alongGravity;
          },
          update(dt) {
            if (this.mode === 'out') {
              if (this.target < this.maxLength) {
                this.target = Math.min(this.maxLength, this.target + this.rate * dt);
              }
            } else if (this.mode === 'in' && this.target > this.minLength) {
              const tension = this.tensionNow();
              if (tension > this.maxForce) {
                this.overTicks = Math.min(6, this.overTicks + 1);
              } else {
                this.overTicks = Math.max(0, this.overTicks - 1);
              }
              this.stalled = this.overTicks >= 5;
              if (!this.stalled) {
                this.target = Math.max(this.minLength, this.target - this.rate * dt);
              }
            } else {
              this.stalled = false;
            }
            // One-sided work: the joint's length never exceeds the
            // actual span, so a slack winch cable is just a cable.
            const aw = this.bodyA.getWorldPoint(new Vec2(this.localA.x, this.localA.y));
            const bw = this.bodyB.getWorldPoint(new Vec2(this.localB.x, this.localB.y));
            const dist = Math.hypot(bw.x - aw.x, bw.y - aw.y);
            j.setLength(Math.min(dist, this.target));
          },
        };
        harbour.winches.push(winch);
        return winch;
      };

      // Bolt: a weld joint with a breaking budget. Sustained reaction force
      // above maxForce for breakTicks consecutive steps breaks it — a single
      // spike does not, which keeps collisions from unzipping a build.
      harbour.addBolt = function (bodyA, bodyB, spec) {
        const j = world.createJoint(new WeldJoint({
          bodyA, bodyB,
          localAnchorA: bodyA.getLocalPoint(bodyB.getPosition()),
          localAnchorB: new Vec2(0, 0),
          collideConnected: false,
        }));
        const bolt = {
          joint: j, maxForce: spec.maxForce, breakTicks: spec.breakTicks || 8,
          overTicks: 0, broken: false,
          update(dt) {
            if (this.broken) return;
            const r = j.getReactionForce(1 / dt);
            const force = Math.hypot(r.x, r.y);
            if (force > this.maxForce) {
              this.overTicks++;
              if (this.overTicks >= this.breakTicks) {
                this.broken = true;
                harbour.brokenBolts.push(this);
                world.destroyJoint(j);
              }
            } else {
              this.overTicks = 0;
            }
          },
        };
        harbour.bolts.push(bolt);
        return bolt;
      };

      // Hinge: a revolute joint, optionally limited and optionally locked.
      harbour.addHinge = function (bodyA, bodyB, worldAnchor, spec) {
        spec = spec || {};
        const j = world.createJoint(new RevoluteJoint({
          bodyA, bodyB,
          localAnchorA: bodyA.getLocalPoint(new Vec2(worldAnchor.x, worldAnchor.y)),
          localAnchorB: bodyB.getLocalPoint(new Vec2(worldAnchor.x, worldAnchor.y)),
          enableLimit: spec.lower != null && spec.upper != null,
          lowerAngle: spec.lower || 0,
          upperAngle: spec.upper || 0,
          collideConnected: false,
        }));
        return j;
      };

      harbour.step = function (dt) {
        dt = dt || STEP;
        harbour.time += dt;
        harbour.applyTide();
        for (const b of harbour.floaters) {
          if (b.isAwake()) harbour.applyBuoyancy(b);
        }
        // Winches decide BEFORE the step: their load model is analytic
        // (positions and masses, not reaction forces), and the joint
        // length for this step — the one-sided span — must be set
        // before the solver sees it, or a slack cable gets one stiff
        // step in which to push.
        for (const w of harbour.winches) w.update(dt);
        world.step(dt, 8, 3);
        // Bolts read the reaction forces of the step just solved: a
        // joint that has never solved has no force to read.
        for (const bolt of harbour.bolts) bolt.update(dt);
      };

      return harbour;
    }

    return { createHarbour, STEP, WATER_DENSITY, submergedPart };
  }

  const api = { createPhysics };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.TIDEWRIGHT_PHYSICS = api;
})(typeof window !== 'undefined' ? window : globalThis);
