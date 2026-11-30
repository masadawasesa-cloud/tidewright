'use strict';
/*
 * main.js — TIDEWRIGHT's state machine and game loop.
 *
 * Screens: title → build (frozen) → run (the tide schedule runs, winches
 * are live) → done. The world is always rebuilt from the blueprint data,
 * never patched, so Reset means the same thing everywhere: your exact
 * design, again. The success rule is the one the reference rigs were
 * tested against: crate centre in the zone, slower than 0.2 m/s and
 * 0.3 rad/s, held for a full two seconds — and, on Heavy Reach, the
 * hold counts only while the tide is falling, as its goal promises.
 */

(function () {
  const P = window.TIDEWRIGHT_PHYSICS.createPhysics(window.planck);
  const Parts = window.TIDEWRIGHT_PARTS;
  const Contracts = window.TIDEWRIGHT_CONTRACTS.CONTRACTS;
  const Render = window.TIDEWRIGHT_RENDER;
  const Editor = window.TIDEWRIGHT_EDITOR.createEditor();
  const Audio = window.TIDEWRIGHT_AUDIO;

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  let best = {};
  try { best = JSON.parse(localStorage.getItem('tw-best') || '{}'); } catch (e) { best = {}; }

  const S = {
    screen: 'title',
    contracts: Contracts,
    contractIndex: 0,
    contract: Contracts[0],
    harbour: null,
    built: null,
    blueprint: Parts.emptyBlueprint(),
    mode: 'build',
    paused: false,
    tool: 'timber',
    ghostAngle: 0,
    ghost: null,
    pendingLink: null,
    selection: null,
    mouse: { sx: 0, sy: 0, wx: 0, wy: 0 },
    message: '', messageKind: 'info', subMessage: '',
    runTime: 0, hold: 0, cost: 0, fallWait: false,
    trails: new Map(), particles: [], rings: [],
    squash: 0, waterTrend: 0,
    reducedMotion: false, muted: Audio.isMuted(),
    showHelp: false, result: null, exp: null,
    zoom: 1, camX: 0, camY: 0.79, camPin: null,
    hit: [], best, time: 0,
  };
  try { S.reducedMotion = localStorage.getItem('tw-motion') === '1' || window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }

  // ---- persistence ---------------------------------------------------------
  function save() {
    // Inside the pontoon experiment the player's own Free Harbour
    // blueprint is sacred: nothing the test does is ever written
    // over it. The stash is restored (and saved) on exit instead.
    if (S.exp) return;
    try { localStorage.setItem('tw-bp-' + S.contract.id, JSON.stringify(S.blueprint)); } catch (e) { /* ignore */ }
  }
  function loadSaved(id) {
    try {
      const raw = localStorage.getItem('tw-bp-' + id);
      if (raw) {
        const contract = Contracts.find(c => c.id === id);
        const extra = contract ? contract.statics.map(s => s.id) : [];
        const bp = Parts.validateBlueprint(JSON.parse(raw), extra);
        if (bp) return bp;
      }
    } catch (e) { /* ignore */ }
    return Parts.emptyBlueprint();
  }

  // One lifecycle reset for every big transition (contract load, run,
  // back to build): no half-finished gesture, ghost, selection or
  // screenshot freeze may leak across it.
  function clearTransient() {
    S.pendingLink = null;
    S.selection = null;
    S.ghost = null;
    Editor.clearDrag();
    S.frozen = false;
    S.camPin = null;
    accumulator = 0;
    wetState.clear();
  }

  // ---- undo ------------------------------------------------------------------
  const undoStack = [], redoStack = [];
  function pushUndo() {
    undoStack.push(JSON.stringify(S.blueprint));
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(S.blueprint));
    S.blueprint = JSON.parse(undoStack.pop());
    afterBlueprintChange('Undone.');
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(S.blueprint));
    S.blueprint = JSON.parse(redoStack.pop());
    afterBlueprintChange('Redone.');
  }
  function afterBlueprintChange(msg) {
    S.pendingLink = null; S.selection = null; Editor.clearDrag();
    rebuild();
    if (msg) setMessage(msg, 'info');
    save();
  }

  // ---- world lifecycle ---------------------------------------------------------
  function rebuild() {
    S.harbour = P.createHarbour({ waterY: S.contract.tide.from });
    S.harbour.setTide(S.contract.tide.from, S.contract.tide.to, S.contract.tide.period, 0);
    S.built = Parts.buildWorld(P, S.harbour, S.contract, S.blueprint);
    S.cost = Parts.blueprintCost(S.blueprint);
    S.trails.clear(); S.particles.length = 0; S.rings.length = 0;
    S.prevWaterY = S.harbour.waterY;
    S.brokenSeen = 0;
    S.stallSeen = new Set();
  }

  function loadContract(i) {
    if (S.exp) {
      // Leaving mid-experiment: hand the player's stashed blueprint
      // straight back to its save slot, untouched by the test.
      try { localStorage.setItem('tw-bp-free-harbour', JSON.stringify(S.exp.stash)); } catch (e) { /* ignore */ }
      S.exp = null;
    }
    S.contractIndex = i;
    S.contract = Contracts[i];
    S.blueprint = loadSaved(S.contract.id);
    undoStack.length = 0; redoStack.length = 0;
    S.mode = 'build'; S.paused = false; S.result = null; S.hold = 0; S.runTime = 0;
    rebuild();
    clearTransient();
    S.screen = 'game';
    setMessage(S.contract.goal, 'info', S.contract.hint);
  }

  function startRun() {
    rebuild();
    clearTransient();
    S.mode = 'run'; S.paused = false; S.runTime = 0; S.hold = 0; S.fallWait = false; S.result = null;
    setMessage('The tide is running. Click a winch drum to reel, hold, or pay out.', 'info',
      S.contract.id === 'free-harbour' ? 'Free harbour — no clock, no zone. Reset when you are done.' : S.contract.hint);
    Audio.click();
  }

  function resetToBuild() {
    S.mode = 'build'; S.paused = false; S.result = null; S.hold = 0; S.runTime = 0;
    rebuild();
    clearTransient();
    setMessage('Back on the slipway — your blueprint, exactly as you left it.', 'info', S.contract.hint);
    if (S.exp && S.exp.lastRun) {
      const exp = S.exp, outcome = exp.lastRun;
      exp.lastRun = null; exp.awashTicks = 0;
      if (outcome === 'invalid') {
        setMessage('That run judged nothing — the pontoon or its load was missing.', 'warn',
          'USE THE LAB FIX restores a judgeable design, or rebuild the pontoon around the load.');
      } else if (outcome === 'noload') {
        setMessage('The load came off — the test is whether the pontoon carries it.', 'warn',
          'USE THE LAB FIX restores the load, or bolt two ballast blocks back on amidships yourself.');
      } else if (outcome === 'awash' && exp.phase !== 'done') {
        setMessage('That is the failure: the deck went under amidships.', 'bad',
          exp.phase === 'try'
            ? 'Even the empty deck drowned — check every hinge is fitted.'
            : 'The flotation was sized for an empty deck. Put flotation under the load and brace across the hinges — or take the lab fix.');
      } else if (outcome === 'held' && exp.phase === 'try') {
        setMessage('The empty pontoon rides the tide. Now press ADD THE LOAD and watch it fail.', 'good');
      } else if (outcome === 'held') {
        setMessage('It held a full tide cycle under load. Experiment complete.', 'good',
          'EXIT TEST hands your own blueprint back, exactly as you left it.');
      }
    }
  }

  // ---- the pontoon experiment (Free Harbour) ------------------------------------------------
  // One directed experiment, built from the owner's proof-lab
  // blueprints — themselves assembled with the editor's own tools:
  // ride the empty pontoon, spoil it with a load, fix the design,
  // and prove the fix over a full tide cycle. The player's own Free
  // Harbour blueprint is stashed on entry and restored on exit;
  // save() refuses to write while the test is open.
  const PONTOON_PARTS = [
    ['p1', 'timber', -12.75, 2.25], ['p2', 'float', -12.75, 1.75], ['p3', 'timber', -10.75, 2.25], ['p4', 'float', -10.75, 1.75],
    ['p5', 'timber', -8.75, 2.25], ['p6', 'float', -8.75, 1.75], ['p7', 'timber', -6.75, 2.25], ['p8', 'float', -6.75, 1.75],
    ['p9', 'timber', -4.75, 2.25], ['p10', 'float', -4.75, 1.75], ['p11', 'timber', -2.75, 2.25], ['p12', 'float', -2.75, 1.75],
  ];
  const PONTOON_LINKS = [
    ['bolt', 'p1', 'p2'], ['hinge', 'quayL', 'p1', -13.65, 2.15], ['bolt', 'p3', 'p4'], ['hinge', 'p1', 'p3', -11.9, 2.25],
    ['bolt', 'p5', 'p6'], ['hinge', 'p3', 'p5', -9.9, 2.25], ['bolt', 'p7', 'p8'], ['hinge', 'p5', 'p7', -7.9, 2.25],
    ['bolt', 'p9', 'p10'], ['hinge', 'p7', 'p9', -5.9, 2.25], ['bolt', 'p11', 'p12'], ['hinge', 'p9', 'p11', -3.9, 2.25],
  ];
  function pontoonBp(extraParts, extraLinks) {
    const bp = Parts.emptyBlueprint();
    for (const [id, kind, x, y] of PONTOON_PARTS.concat(extraParts)) bp.parts.push({ id, kind, x, y, angle: 0 });
    for (const [kind, a, b, px, py] of PONTOON_LINKS.concat(extraLinks)) {
      const link = { kind, a, b, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } };
      if (kind === 'hinge') {
        link.pivot = { x: px, y: py };
        // The locals the editor recorded for these very clicks: the
        // quay pin at its corner, deck pins at the timbers' ends.
        if (a === 'quayL') { link.aLocal = { x: 1.75, y: 4.3 }; link.bLocal = { x: -0.85, y: 0 }; }
        else { link.aLocal = { x: 0.85, y: 0 }; link.bLocal = { x: -0.85, y: 0 }; }
      }
      bp.links.push(link);
    }
    bp.nextId = bp.parts.length + 1;
    return bp;
  }
  const pontoonA = () => pontoonBp([], []);
  const pontoonB = () => pontoonBp(
    [['p13', 'ballast', -6.75, 2.75], ['p14', 'ballast', -6.75, 3.5]],
    [['bolt', 'p7', 'p13'], ['bolt', 'p13', 'p14']]);
  const pontoonC = () => pontoonBp(
    [['p13', 'ballast', -6.75, 2.75], ['p14', 'ballast', -6.75, 3.5],
     ['p15', 'float', -9.75, 1], ['p16', 'float', -7.75, 1], ['p17', 'float', -5.75, 1], ['p18', 'float', -3.75, 1]],
    [['bolt', 'p7', 'p13'], ['bolt', 'p13', 'p14'], ['bolt', 'p4', 'p15'], ['bolt', 'p6', 'p15'],
     ['bolt', 'p6', 'p16'], ['bolt', 'p8', 'p16'], ['bolt', 'p8', 'p17'], ['bolt', 'p10', 'p17'],
     ['bolt', 'p10', 'p18'], ['bolt', 'p12', 'p18']]);

  function expStart() {
    // The experiment is its own workspace: the player's blueprint
    // AND their undo/redo history are stashed, and the test starts
    // with empty stacks, so no experiment snapshot can ever be
    // undone into the player's own design after exit.
    S.exp = {
      phase: 'try', stash: Parts.cloneBlueprint(S.blueprint), lastRun: null, awashTicks: 0,
      undoStash: undoStack.splice(0), redoStash: redoStack.splice(0),
    };
    S.blueprint = pontoonA();
    S.mode = 'build'; S.paused = false; S.result = null;
    rebuild();
    clearTransient();
    setMessage('Pontoon test, 1 of 3 — the empty pontoon. RUN it through a tide cycle.', 'info',
      'Six hinged deck segments on floats, pinned to the quay. It should flex and keep its deck dry.');
    Audio.click();
  }
  function expLoad() {
    if (!S.exp) return;
    S.exp.phase = 'loaded'; S.exp.lastRun = null; S.exp.awashTicks = 0; S.exp.loadX = -6.75;
    S.blueprint = pontoonB();
    rebuild();
    clearTransient();
    setMessage('Pontoon test, 2 of 3 — the load goes on. RUN it and watch the middle.', 'warn',
      'Two ballast blocks amidships. The flotation was sized for an empty deck — that is the point.');
    Audio.click();
  }
  function expFix() {
    if (!S.exp) return;
    S.exp.phase = 'fix'; S.exp.lastRun = null; S.exp.awashTicks = 0;
    S.blueprint = pontoonC();
    rebuild();
    clearTransient();
    setMessage('The lab fix: four more floats under the loaded span, bolted across the hinges.', 'info',
      'Run it for a full tide cycle — or edit it first and run your own version; the test judges the loaded span either way.');
    Audio.click();
  }
  function expExit() {
    if (!S.exp) return;
    const exp = S.exp, stash = exp.stash;
    // Drop every experiment snapshot and hand the player's own
    // history back: after exit, undo moves only through their own
    // designs, exactly as if the test had never opened.
    undoStack.length = 0; redoStack.length = 0;
    undoStack.push(...exp.undoStash); redoStack.push(...exp.redoStash);
    S.exp = null;
    S.mode = 'build'; S.paused = false; S.result = null;
    S.blueprint = stash;
    rebuild();
    clearTransient();
    setMessage('Test closed — your own blueprint is back, exactly as you left it.', 'info', S.contract.hint);
    Audio.click();
  }
  function expJudge() {
    const exp = S.exp;
    if (!exp || S.mode !== 'run') return;
    // A pontoon fails by drowning, not by timer — measured on the
    // span that carries the load (the far end of a hinged pontoon
    // legitimately droops toward the basin at ebb, load or no
    // load). Calibrated against the proof lab's own designs in the
    // real physics: the empty deck's worst dip is 0.21 m, the
    // loaded span drowns 1.17 m under, the lab fix rides 0.61 m
    // clear. The line sits at 0.30 m under, sustained half a second.
    if (!exp.lastRun) {
      // Before any verdict, the thing being tested must exist: a
      // hinged pontoon (deck, flotation, at least one hinge) and —
      // once the load phase starts — the full test load, carried
      // by the construction. An empty slipway used to pass by
      // default, because nothing was there to drown.
      const bp = S.blueprint;
      const hasDeck = bp.parts.some(p => p.kind === 'timber');
      const hasFloat = bp.parts.some(p => p.kind === 'float');
      const hasHinge = bp.links.some(l => l.kind === 'hinge');
      if (!hasDeck || !hasFloat || !hasHinge) {
        exp.lastRun = 'invalid';
        setMessage('The pontoon itself is gone — there is nothing here to judge.', 'warn',
          'EXIT TEST and re-enter to restore the test rig, or rebuild a hinged pontoon on floats.');
        return;
      }
      if (exp.phase !== 'try' && exp.loadX != null) {
        const loads = bp.parts.filter(p => p.kind === 'ballast' && Math.abs(p.x - exp.loadX) <= 1.6);
        if (loads.length < 2) {
          exp.lastRun = 'noload';
          setMessage('The load came off — an empty deck proves nothing.', 'warn',
            'The test load is two ballast blocks amidships. The lab fix puts them back.');
          return;
        }
        const decksNear = bp.parts.some(p => p.kind === 'timber' && Math.abs(p.x - exp.loadX) <= 2.2);
        // The load must be construction, not coincidence: some link
        // path from a load block must reach a deck or a float.
        const adj = new Map();
        for (const l of bp.links) {
          if (!adj.has(l.a)) adj.set(l.a, []);
          if (!adj.has(l.b)) adj.set(l.b, []);
          adj.get(l.a).push(l.b); adj.get(l.b).push(l.a);
        }
        const kindOf = id => { const p = bp.parts.find(q => q.id === id); return p ? p.kind : null; };
        const seen = new Set(loads.map(p => p.id)), queue = [...seen];
        let connected = false;
        while (queue.length) {
          const id = queue.pop();
          const k = kindOf(id);
          if (k === 'timber' || k === 'float') { connected = true; break; }
          for (const n of adj.get(id) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
        }
        if (!decksNear || !connected) {
          exp.lastRun = 'invalid';
          setMessage('The load is not carried by any deck — it has to ride on the pontoon.', 'warn',
            'Bolt the load to the deck, the way the lab designs do.');
          return;
        }
        // And it must be carried in fact: a load block lying on the
        // basin floor sits metres below the waterline, while a
        // carried one rides within a metre of it even as its span
        // drowns (that case is the awash verdict below, not this).
        const carried = loads.every(p => {
          const b = S.built.bodies[p.id];
          return b && b.getPosition().y > S.harbour.waterY - 1.2;
        });
        if (!carried) {
          exp.lastRun = 'invalid';
          setMessage('The load is in the water, not on the pontoon.', 'warn',
            'A carried load rides with the deck. This one fell off or was never aboard.');
          return;
        }
      }
    }
    let awash = false;
    for (const part of S.blueprint.parts) {
      if (part.kind !== 'timber') continue;
      if (exp.loadX != null && exp.phase !== 'try' && Math.abs(part.x - exp.loadX) > 1.6) continue;
      const body = S.built.bodies[part.id];
      if (body && body.getPosition().y < S.harbour.waterY - 0.30) awash = true;
    }
    exp.awashTicks = awash ? exp.awashTicks + 1 : 0;
    if (exp.awashTicks > 30 && !exp.lastRun) {
      exp.lastRun = 'awash';
      setMessage('The deck is awash — the span is drowning under its load.', 'bad',
        'Reset, and rethink where the flotation sits.');
    }
    if (S.runTime >= S.contract.tide.period && !exp.lastRun) {
      exp.lastRun = 'held';
      if (exp.phase === 'try') {
        setMessage('It rode a whole tide cycle, flexing at the hinges. Reset, then ADD THE LOAD.', 'good');
      } else {
        exp.phase = 'done';
        setMessage('It held a whole tide cycle with the load on. That is a working pontoon.', 'good',
          'EXIT TEST hands your own blueprint back, untouched.');
      }
    }
  }

  function backToContracts() {
    S.screen = 'title';
    S.mode = 'build'; S.paused = false; S.result = null; S.showHelp = false;
    rebuild();
    clearTransient();
  }

  function finishRun(failed) {
    S.mode = 'done';
    const stars = failed ? 0 : (S.cost <= S.contract.par ? 3 : S.cost <= S.contract.par + 4 ? 2 : 1);
    S.result = { failed, stars, time: S.runTime, cost: S.cost };
    if (!failed) {
      setMessage('Delivered — the crate is resting in the zone.', 'good', 'Reset keeps this blueprint exactly; a leaner rig is the only way up.');
      Audio.win();
      if (S.contract.par && stars > (best[S.contract.id] || 0)) {
        best[S.contract.id] = stars;
        try { localStorage.setItem('tw-best', JSON.stringify(best)); } catch (e) { /* ignore */ }
      }
    } else {
      setMessage('The tide is spent and the crate never settled.', 'bad', 'Reset keeps this blueprint exactly — change one thing and run it again.');
    }
  }

  function setMessage(text, kind, sub) {
    S.message = text; S.messageKind = kind || 'info';
    S.subMessage = sub || '';
  }
  S.setMessage = setMessage;
  S.pushUndo = pushUndo;
  S.rebuild = function () { rebuild(); save(); };
  S.save = save;

  // ---- effects ---------------------------------------------------------------------
  function spawnParticles(x, y, n, colour, speed) {
    if (S.reducedMotion) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (0.4 + Math.random() * 0.6) * speed;
      S.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + speed * 0.3,
        life: 0.7 + Math.random() * 0.5, maxLife: 1.1, colour, size: 2 + Math.random() * 3,
      });
    }
  }
  function updateEffects(dt) {
    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.life -= dt;
      if (p.life <= 0) { S.particles.splice(i, 1); continue; }
      p.vy -= 4.5 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (let i = S.rings.length - 1; i >= 0; i--) {
      const r = S.rings[i];
      r.life -= dt; r.r += dt * 1.6;
      if (r.life <= 0) S.rings.splice(i, 1);
    }
    S.squash = Math.max(0, S.squash - dt * 2.2);
    // Trails for the crate and anything moving fast.
    if (S.built) {
      for (const key of Object.keys(S.built.bodies)) {
        const b = S.built.bodies[key];
        if (b.getType() !== 'dynamic') continue;
        const v = b.getLinearVelocity();
        const speed = Math.hypot(v.x, v.y);
        const id = (b.getUserData() || {}).id || key;
        if (speed > 2.4 && !S.reducedMotion) {
          if (!S.trails.has(id)) S.trails.set(id, []);
          const pts = S.trails.get(id);
          pts.push({ x: b.getPosition().x, y: b.getPosition().y });
          if (pts.length > 16) pts.shift();
        } else if (S.trails.has(id)) {
          const pts = S.trails.get(id);
          pts.shift();
          if (!pts.length) S.trails.delete(id);
        }
      }
    }
  }

  // ---- run simulation ------------------------------------------------------------------
  let accumulator = 0;
  function stepRun(dt) {
    let prevY = S.harbour.waterY;
    const steps = Math.max(1, Math.round(dt / P.STEP));
    for (let i = 0; i < steps; i++) {
      S.harbour.step(P.STEP);
      // Tidal current: flood stronger than ebb, plus the contract's bias —
      // the same model the reference rigs were verified against.
      const deriv = (S.harbour.waterY - prevY) / P.STEP;
      prevY = S.harbour.waterY;
      const flood = Math.max(0, deriv) * 2.2 * 1.35;
      const ebb = Math.min(0, deriv) * 2.2;
      const inst = Math.max(-0.7, Math.min(1.2, flood + ebb + S.contract.currentBias));
      S.harbour.currentX += (inst - S.harbour.currentX) * 0.05;
      S.runTime += P.STEP;
    }
    S.waterTrend = (S.harbour.waterY - S.prevWaterY) / Math.max(dt, 0.001);
    S.prevWaterY = S.harbour.waterY;
    Audio.setWater(S.harbour.currentX);

    // Bolt breaks and winch stalls are the diagnosis channel.
    if (S.harbour.brokenBolts.length > S.brokenSeen) {
      S.brokenSeen = S.harbour.brokenBolts.length;
      const bolt = S.harbour.brokenBolts[S.brokenSeen - 1];
      const p = bolt.joint.getBodyB().getPosition();
      spawnParticles(p.x, p.y, 16, '#d8c9a3', 2.2);
      S.rings.push({ x: p.x, y: p.y, r: 0.2, life: 0.5, maxLife: 0.5 });
      Audio.snap();
      setMessage('A bolt let go! Watch which joint was carrying what — that is the lesson.', 'bad');
    }
    for (const rec of S.built.links) {
      if (rec.spec.kind !== 'winch') continue;
      const w = rec.winch;
      if (w.stalled && !S.stallSeen.has(w)) {
        S.stallSeen.add(w);
        Audio.stall();
        setMessage('Winch stalled — the hanging load beats its 75 N rating. Let the tide get under it.', 'warn');
      } else if (!w.stalled) {
        S.stallSeen.delete(w);
      }
    }

    // Bolt strain is audible before it is visible: a bolt whose
    // overload counter is running creaks.
    for (const rec of S.built.links) {
      if (rec.spec.kind !== 'bolt' || !rec.bolt || rec.bolt.broken) continue;
      if (rec.bolt.overTicks > 0 && !rec.creakSeen) { rec.creakSeen = true; Audio.creak(); }
      else if (rec.bolt.overTicks === 0) rec.creakSeen = false;
    }

    // Success: the tested rule. The hold is a full two seconds,
    // continuous — the moment the crate leaves the zone or stirs, the
    // count starts over. A contract with a named support also demands
    // the crate actually rest on it, not dangle in the zone on a rope.
    // A contract whose goal names the falling tide (Heavy Reach:
    // "leave it resting there as the tide falls") also demands the
    // water actually be falling while the hold runs — resting on the
    // flood proves nothing about the ebb.
    const c = S.contract;
    if (c.zone) {
      const crate = S.built.crate;
      const p = crate.getPosition(), v = crate.getLinearVelocity();
      const inside = p.x >= c.zone.x0 && p.x <= c.zone.x1 && p.y >= c.zone.y0 && p.y <= c.zone.y1;
      const calm = Math.hypot(v.x, v.y) < 0.2 && Math.abs(crate.getAngularVelocity()) < 0.3;
      let supported = true;
      if (c.support && S.built.bodies[c.support]) {
        supported = false;
        const supportBody = S.built.bodies[c.support];
        for (let e = crate.getContactList(); e; e = e.next) {
          if (e.other === supportBody && e.contact && e.contact.isTouching()) { supported = true; break; }
        }
      }
      const tideOk = !c.requireFalling || S.waterTrend < -0.004;
      if (inside && calm && supported && !tideOk && !S.fallWait) {
        S.fallWait = true;
        setMessage('Resting on the ledge — now it must stay there as the tide falls.', 'warn',
          'The hold only counts while the water is falling. Watch the tide gauge.');
      }
      if (!inside) S.fallWait = false;
      if (inside && calm && supported && tideOk) {
        S.hold += dt;
        if (S.hold >= 2) { finishRun(false); return; }
      } else {
        S.hold = 0;
      }
      if (c.timeLimit && S.runTime > c.timeLimit) { finishRun(true); return; }
    }
    expJudge();
  }

  // ---- input ------------------------------------------------------------------------------
  function canvasPos(ev) {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left) * (1280 / r.width), y: (ev.clientY - r.top) * (720 / r.height) };
  }
  function hitAt(x, y) {
    for (let i = S.hit.length - 1; i >= 0; i--) {
      const h = S.hit[i];
      if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h.id;
    }
    return null;
  }
  function handleAction(id) {
    Audio.unlock();
    if (id.startsWith('tool:')) { S.tool = id.slice(5); S.pendingLink = null; Audio.click(); return; }
    if (id.startsWith('contract:')) { loadContract(parseInt(id.slice(9), 10)); Audio.click(); return; }
    if (id.startsWith('winch:')) {
      // A HUD winch chip: the same cycle as clicking the drum itself,
      // for when the drum is off-screen at the far anchor.
      const recs = (S.built ? S.built.links : []).filter(l => l.spec.kind === 'winch');
      const rec = recs[parseInt(id.slice(6), 10)];
      if (rec && rec.winch) {
        const w = rec.winch;
        w.mode = w.mode === 'in' ? 'hold' : w.mode === 'hold' ? 'out' : 'in';
        setMessage('Winch: ' + (w.mode === 'in' ? 'REELING IN' : w.mode === 'hold' ? 'HOLDING' : 'PAYING OUT') + '.', 'info');
        Audio.click();
      }
      return;
    }
    switch (id) {
      case 'act:contracts': backToContracts(); Audio.click(); break;
      case 'act:zoomin': S.zoom = Math.min(2.05, S.zoom * 1.45); Audio.click(); break;
      case 'act:zoomout': S.zoom = Math.max(1, S.zoom / 1.45); Audio.click(); break;
      case 'act:run': startRun(); break;
      case 'act:reset': resetToBuild(); Audio.click(); break;
      case 'act:edit': resetToBuild(); Audio.click(); break;
      case 'act:pause': S.paused = !S.paused; Audio.click(); break;
      case 'act:clear':
        pushUndo(); S.blueprint = Parts.emptyBlueprint(); afterBlueprintChange('Slipway cleared.'); break;
      case 'act:next': loadContract(Math.min(2, S.contractIndex + 1)); break;
      case 'act:experiment': expStart(); break;
      case 'exp:load': expLoad(); break;
      case 'exp:fix': expFix(); break;
      case 'exp:exit': expExit(); break;
      case 'act:replay': startRun(); break;
      case 'act:sound': S.muted = Audio.toggleMute(); break;
      case 'act:motion':
        S.reducedMotion = !S.reducedMotion;
        try { localStorage.setItem('tw-motion', S.reducedMotion ? '1' : '0'); } catch (e) { /* ignore */ }
        break;
      case 'act:help': S.showHelp = !S.showHelp; Audio.click(); break;
      case 'act:export': {
        const blob = new Blob([JSON.stringify(S.blueprint, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'tidewright-blueprint.json';
        a.click();
        URL.revokeObjectURL(a.href);
        break;
      }
      case 'act:import': document.getElementById('importFile').click(); break;
    }
  }

  canvas.addEventListener('pointerdown', ev => {
    Audio.unlock();
    try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* older browser */ }
    const pos = canvasPos(ev);
    S.mouse.sx = pos.x; S.mouse.sy = pos.y;
    const w = Render.toWorld(pos.x, pos.y);
    S.mouse.wx = w.x; S.mouse.wy = w.y;
    // The help panel is a modal layer: while it is up, only its own
    // CLOSE answers — a click anywhere else just closes it, and no
    // control underneath ever sees the click.
    if (S.showHelp) {
      const hit = hitAt(pos.x, pos.y);
      if (hit === 'act:help') handleAction(hit);
      else S.showHelp = false;
      return;
    }
    if (ev.button === 2) {
      if (S.screen === 'game' && S.mode === 'build') {
        const keep = S.tool; S.tool = 'erase';
        Editor.pointerDown(S, w.x, w.y);
        S.tool = keep;
      }
      return;
    }
    const hit = hitAt(pos.x, pos.y);
    if (hit) { handleAction(hit); return; }
    if (S.screen === 'title') return;
    if (S.mode === 'build') Editor.pointerDown(S, w.x, w.y);
    else if (S.mode === 'run' && !S.paused) Editor.runClick(S, w.x, w.y);
  });
  canvas.addEventListener('pointermove', ev => {
    const pos = canvasPos(ev);
    S.mouse.sx = pos.x; S.mouse.sy = pos.y;
    const w = Render.toWorld(pos.x, pos.y);
    S.mouse.wx = w.x; S.mouse.wy = w.y;
    if (S.screen === 'game' && S.mode === 'build') Editor.pointerMove(S, w.x, w.y);
  });
  function endPointer() { if (S.mode === 'build') Editor.pointerUp(S); else Editor.clearDrag(); }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('blur', () => Editor.clearDrag());
  canvas.addEventListener('contextmenu', ev => ev.preventDefault());
  document.getElementById('importFile').addEventListener('change', ev => {
    const file = ev.target.files[0];
    if (!file) return;
    file.text().then(txt => {
      // Transactional: parse and validate fully, and only then touch
      // live state. A bad file leaves the current blueprint untouched.
      let bp = null;
      try {
        bp = Parts.validateBlueprint(JSON.parse(txt), S.contract.statics.map(s => s.id));
      } catch (e) { bp = null; }
      if (!bp || S.mode !== 'build') {
        setMessage('That file is not a TIDEWRIGHT blueprint — your current design is untouched.', 'bad');
        return;
      }
      pushUndo();
      S.blueprint = bp;
      afterBlueprintChange('Blueprint imported.');
    });
    ev.target.value = '';
  });

  window.addEventListener('keydown', ev => {
    if (ev.key === 'm' || ev.key === 'M') { Audio.unlock(); S.muted = Audio.toggleMute(); return; }
    if (S.screen !== 'game') return;
    // While Help is up it owns the keyboard: close keys only.
    if (S.showHelp) {
      if (ev.key === 'h' || ev.key === 'H' || ev.key === '?' || ev.key === 'Escape') S.showHelp = false;
      return;
    }
    if (ev.key === 'Escape') { backToContracts(); return; }
    if (ev.key === '+' || ev.key === '=') { S.zoom = Math.min(2.05, S.zoom * 1.45); return; }
    if (ev.key === '-' || ev.key === '_') { S.zoom = Math.max(1, S.zoom / 1.45); return; }
    // Undo/redo are build-mode hands. During a run they would rebuild
    // the world under a live contract clock — refused, not half-done.
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      if (S.mode === 'build') { ev.shiftKey ? redo() : undo(); }
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
      ev.preventDefault();
      if (S.mode === 'build') redo();
      return;
    }
    if (S.mode === 'build') {
      const toolKeys = { 1: 'timber', 2: 'steel', 3: 'float', 4: 'ballast', 5: 'bolt', 6: 'hinge', 7: 'cable', 8: 'winch', v: 'move', e: 'erase' };
      if (toolKeys[ev.key]) { S.tool = toolKeys[ev.key]; S.pendingLink = null; return; }
      if (ev.key === 'r' || ev.key === 'R') Editor.rotateSelected(S, 1);
      else if (ev.key === 'q' || ev.key === 'Q') Editor.rotateSelected(S, -1);
      else if (ev.key === 'Delete' || ev.key === 'Backspace') Editor.deleteSelected(S);
      else if (ev.key === ' ') { ev.preventDefault(); startRun(); }
    } else if (S.mode === 'run') {
      if (ev.key === ' ') { ev.preventDefault(); S.paused = !S.paused; }
    }
    if (ev.key === 'h' || ev.key === 'H' || ev.key === '?') S.showHelp = !S.showHelp;
  });

  // ---- splash + impact sensing ----------------------------------------------------------------
  const wetState = new Map();
  function senseEffects(dt) {
    if (!S.built || S.mode !== 'run') return;
    const wy = S.harbour.waterY;
    for (const key of Object.keys(S.built.bodies)) {
      const b = S.built.bodies[key];
      if (b.getType() !== 'dynamic') continue;
      const id = (b.getUserData() || {}).id || key;
      const p = b.getPosition(), v = b.getLinearVelocity();
      const wasWet = wetState.get(id);
      const isWet = p.y < wy;
      if (wasWet === false && isWet && Math.abs(v.y) > 1.0) {
        spawnParticles(p.x, wy, 10, '#cfeef5', 1.6);
        Audio.splash(Math.abs(v.y));
      }
      if (wasWet === true && !isWet && v.y > 1.4) spawnParticles(p.x, wy, 6, '#cfeef5', 1.2);
      wetState.set(id, isWet);
    }
  }

  // ---- shot staging (for the entry screenshots) ---------------------------------------------------
  function collarBlueprint(contract) {
    const bp = Parts.emptyBlueprint();
    const c = contract.crate;
    const spots = [
      { x: c.x - 0.95, y: c.y + 0.05 }, { x: c.x + 0.95, y: c.y + 0.05 }, { x: c.x, y: c.y + 0.70 },
    ];
    for (const s of spots) {
      const id = 'p' + bp.nextId++;
      bp.parts.push({ id, kind: 'float', x: s.x, y: s.y, angle: 0 });
      bp.links.push({ kind: 'bolt', a: 'crate', b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
    }
    return bp;
  }
  function bigRaftBlueprint(contract) {
    // The collar, grown: two outrigger floats bolted to the side floats
    // and a deck timber lashed across the top — a raft with a real
    // silhouette, staged big in the cover frame.
    const bp = collarBlueprint(contract);
    const c = contract.crate;
    const [leftFloat, rightFloat, topFloat] = bp.parts;
    const deckId = 'p' + bp.nextId++;
    bp.parts.push({ id: deckId, kind: 'timber', x: c.x, y: c.y + 1.05, angle: 0 });
    bp.links.push({ kind: 'bolt', a: topFloat.id, b: deckId, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
    for (const [dx, host] of [[-2.25, leftFloat], [2.25, rightFloat]]) {
      const id = 'p' + bp.nextId++;
      bp.parts.push({ id, kind: 'float', x: c.x + dx, y: c.y + 0.05, angle: 0 });
      bp.links.push({ kind: 'bolt', a: host.id, b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
    }
    return bp;
  }

  // Every staged fixture must be a rig the player could actually
  // build with the editor's own hands, in three senses: each part's
  // opening pose passes the editor's placement validator; each bolt
  // or hinge joins two things the editor's touch rule (AABB gap at
  // most 0.35 m, measured exactly as the editor measures it) would
  // accept; and every pose sits on the grids the UI itself can reach
  // (0.05 m drag grid, 15-degree rotation steps). Published on
  // window for the capture tooling to assert — and to stop on.
  function shotValidity() {
    const bad = [];
    const onGrid = v => Math.abs(v / 0.05 - Math.round(v / 0.05)) < 0.01;
    for (const part of S.blueprint.parts) {
      if (!window.TIDEWRIGHT_EDITOR.placementValid(S, part.kind, part.x, part.y, part.angle || 0, part.id)) bad.push(part.id + ':' + part.kind + ':placement');
      if (!onGrid(part.x) || !onGrid(part.y)) bad.push(part.id + ':' + part.kind + ':grid');
      const steps = (part.angle || 0) / (Math.PI / 12);
      if (Math.abs(steps - Math.round(steps)) > 0.01) bad.push(part.id + ':' + part.kind + ':rotation');
    }
    const boxes = {};
    const addBox = (id, cx, cy, hw, hh, ang) => {
      const a = Math.abs(ang || 0);
      const ex = hw * Math.abs(Math.cos(a)) + hh * Math.abs(Math.sin(a));
      const ey = hw * Math.abs(Math.sin(a)) + hh * Math.abs(Math.cos(a));
      boxes[id] = { x0: cx - ex, x1: cx + ex, y0: cy - ey, y1: cy + ey };
    };
    for (const s of S.contract.statics) addBox(s.id, s.x, s.y, s.hw, s.hh, 0);
    const cs = S.contract.heavy ? Parts.HEAVY_CRATE : Parts.CRATE;
    addBox('crate', S.contract.crate.x, S.contract.crate.y, cs.w / 2, cs.h / 2, 0);
    for (const part of S.blueprint.parts) { const t = Parts.TOOLS[part.kind]; addBox(part.id, part.x, part.y, t.w / 2, t.h / 2, part.angle || 0); }
    const gapOf = (a, b) => Math.hypot(
      Math.max(0, Math.max(a.x0 - b.x1, b.x0 - a.x1)),
      Math.max(0, Math.max(a.y0 - b.y1, b.y0 - a.y1)));
    for (const link of S.blueprint.links) {
      if (link.kind !== 'bolt' && link.kind !== 'hinge') continue;
      const A = boxes[link.a], B = boxes[link.b];
      if (A && B && gapOf(A, B) > 0.35) bad.push('link:' + link.kind + ':' + link.a + '-' + link.b + ':gap' + gapOf(A, B).toFixed(2));
    }
    // A hinge must be one the Hinge tool could have clicked into
    // being: the editor records the pivot from a click ON the first
    // body and derives aLocal from that same click, while bLocal is
    // a click on the second body. Anything else is a pivot floating
    // in the air between the two — planck would still swing on it,
    // but no player's hand ever put it there.
    const poseOf = id => {
      if (id === 'crate') return { x: S.contract.crate.x, y: S.contract.crate.y, ang: 0, hw: cs.w / 2, hh: cs.h / 2 };
      const st = S.contract.statics.find(s => s.id === id);
      if (st) return { x: st.x, y: st.y, ang: 0, hw: st.hw, hh: st.hh };
      const part = S.blueprint.parts.find(p => p.id === id);
      if (part) { const t = Parts.TOOLS[part.kind]; return { x: part.x, y: part.y, ang: part.angle || 0, hw: t.w / 2, hh: t.h / 2 }; }
      return null;
    };
    const toLocalOf = (pose, wx, wy) => {
      const dx = wx - pose.x, dy = wy - pose.y;
      const co = Math.cos(pose.ang), si = Math.sin(pose.ang);
      return { x: dx * co + dy * si, y: -dx * si + dy * co };
    };
    for (const link of S.blueprint.links) {
      if (link.kind !== 'hinge' || !link.pivot) continue;
      const pa = poseOf(link.a), pb = poseOf(link.b);
      if (!pa || !pb) continue;
      const lp = toLocalOf(pa, link.pivot.x, link.pivot.y);
      if (Math.abs(lp.x) > pa.hw + 0.001 || Math.abs(lp.y) > pa.hh + 0.001) bad.push('link:hinge:' + link.a + '-' + link.b + ':pivot-off-body');
      if (link.aLocal && (Math.abs(lp.x - link.aLocal.x) > 0.01 || Math.abs(lp.y - link.aLocal.y) > 0.01)) bad.push('link:hinge:' + link.a + '-' + link.b + ':pivot-anchor-mismatch');
      if (link.bLocal && (Math.abs(link.bLocal.x) > pb.hw + 0.001 || Math.abs(link.bLocal.y) > pb.hh + 0.001)) bad.push('link:hinge:' + link.a + '-' + link.b + ':blocal-off-body');
    }
    window.__twShotValidity = bad;
    return bad;
  }

  // The staging guard the validator's comment always promised: a
  // fixture that fails shotValidity is not staged at all — no frozen
  // frame, no screenshot, just the refusal on the record.
  function stagingLegal() {
    if (!window.__twShotValidity || !window.__twShotValidity.length) return true;
    S.shotAborted = window.__twShotValidity.slice();
    setMessage('Staging refused — fixture is not editor-buildable: ' + S.shotAborted[0], 'warn');
    return false;
  }

  function stageShot(name) {
    if (name === 'cover') {
      loadContract(0);
      S.blueprint = bigRaftBlueprint(S.contract);
      S.zoom = 2.05;
      startRun();
      shotValidity();
      if (!stagingLegal()) return;
      let guard = 0;
      while (guard++ < 60 * 45) {
        stepRun(P.STEP);
        const p = S.built.crate.getPosition();
        if (S.harbour.waterY > 0.3 && p.x > 4.2) break;
      }
      S.frozen = true;
      const p = S.built.crate.getPosition();
      S.camX = p.x; S.camY = p.y + 0.6;
      setMessage(S.contract.goal, 'info', 'Mid-lift on the flood — the raft is doing the carrying.');
    } else if (name === 'build') {
      loadContract(1);
      S.blueprint = collarBlueprint(S.contract);
      // A hinged timber arm off the crate, plus the working winch rig:
      // the build frame shows three connector kinds at once.
      const c = S.contract.crate;
      const armId = 'p' + S.blueprint.nextId++;
      S.blueprint.parts.push({ id: armId, kind: 'timber', x: c.x - 1.55, y: c.y + 0.7, angle: Math.PI / 12 });
      S.blueprint.links.push({ kind: 'hinge', a: 'crate', b: armId, aLocal: { x: -0.3, y: 0.3 }, bLocal: { x: 0.8, y: 0 }, pivot: { x: c.x - 0.30, y: c.y + 0.30 } });
      S.blueprint.links.push({ kind: 'winch', a: 'postR', b: 'crate', aLocal: { x: 0, y: 0.2 }, bLocal: { x: 0.3, y: 0.3 } });
      rebuild(); S.cost = Parts.blueprintCost(S.blueprint);
      shotValidity();
      if (!stagingLegal()) return;
      // Full-basin framing: the build frame must show the load AND the
      // far-post anchor the winch pulls from, with the cable between.
      S.zoom = 1.15;
      S.camPin = { x: 1.9, y: -1.7 };
      S.camX = S.camPin.x; S.camY = S.camPin.y;
      S.tool = 'float';
      S.mouse.wx = -5.0; S.mouse.wy = -4.6;
      S.mouse.sx = Render.sx(-0.5); S.mouse.sy = Render.sy(-3.2);
      Editor.updateGhost(S);
      S.selection = { body: S.built.bodies[armId], partId: armId };
      setMessage('Rig the winch from the far post — the ebb will not wait.', 'info', S.contract.hint);
    } else if (name === 'crane') {
      // The counterweight crane, staged in Free Harbour from the
      // blueprint the owner first built with the editor's own tools
      // and proved in his proof lab: two ballast counterweights
      // bolted over the hinge walk the arm down, and a third ballast
      // rides up on a cable at the far end. No winch, no motor —
      // gravity does the lifting, which is the sandbox's depth
      // showing beyond collars and contract rigs.
      loadContract(3);
      const bp = Parts.emptyBlueprint();
      bp.parts.push({ id: 'p1', kind: 'timber', x: -14.95, y: 3.65, angle: 0 });
      bp.parts.push({ id: 'p2', kind: 'timber', x: -13.15, y: 3.65, angle: 0 });
      bp.parts.push({ id: 'p3', kind: 'ballast', x: -15.6, y: 4.05, angle: 0 });
      bp.parts.push({ id: 'p4', kind: 'ballast', x: -15.6, y: 4.65, angle: 0 });
      bp.parts.push({ id: 'p5', kind: 'ballast', x: -12.4, y: 3.2, angle: 0 });
      bp.links.push({ kind: 'bolt', a: 'p1', b: 'p2', aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
      bp.links.push({ kind: 'hinge', a: 'postL', b: 'p1', aLocal: { x: 0, y: 0.5 }, bLocal: { x: 0.75, y: 0 }, pivot: { x: -14.2, y: 3.25 } });
      bp.links.push({ kind: 'bolt', a: 'p1', b: 'p3', aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
      bp.links.push({ kind: 'bolt', a: 'p3', b: 'p4', aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
      bp.links.push({ kind: 'cable', a: 'p2', b: 'p5', aLocal: { x: 0.85, y: 0 }, bLocal: { x: 0, y: 0.25 } });
      bp.nextId = 6;
      S.blueprint = bp;
      startRun();
      shotValidity();
      if (!stagingLegal()) return;
      S.zoom = 3.8;
      S.camPin = { x: -14.0, y: 3.35 };
      S.camX = S.camPin.x; S.camY = S.camPin.y;
      const load = S.built.bodies.p5;
      let guard = 0;
      while (guard++ < 60 * 15) {
        stepRun(P.STEP);
        if (load.getPosition().y > 4.0) break;
      }
      S.frozen = true;
      setMessage('No winch, no motor: two counterweights walk the arm down, and the load rides up.', 'info');
    } else if (name === 'stress') {
      loadContract(1);
      // An honest overload: one bolt at the post carries a timber beam and
      // a chain of thirteen ballast blocks — about 136 N through a bolt
      // rated at 130. It lets go almost at once, and keeps letting go.
      // The beam now touches the post it hangs from.
      const bp = Parts.emptyBlueprint();
      const beamId = 'p' + bp.nextId++;
      bp.parts.push({ id: beamId, kind: 'timber', x: 13.1, y: 2.30, angle: 0 });
      bp.links.push({ kind: 'bolt', a: 'postR', b: beamId, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
      let prev = beamId;
      for (let i = 0; i < 13; i++) {
        const id = 'p' + bp.nextId++;
        bp.parts.push({ id, kind: 'ballast', x: 12.9, y: 1.65 - i * 0.60, angle: 0 });
        bp.links.push({ kind: 'bolt', a: prev, b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
        prev = id;
      }
      S.blueprint = bp;
      startRun();
      shotValidity();
      if (!stagingLegal()) return;
      S.zoom = 1.85;
      S.camPin = { x: 11.8, y: -1.25 };
      S.camX = S.camPin.x; S.camY = S.camPin.y;
      let guard = 0;
      while (guard++ < 60 * 20 && S.harbour.brokenBolts.length === 0) stepRun(P.STEP);
      for (let i = 0; i < 25; i++) stepRun(P.STEP);
      S.frozen = true;
      setMessage('A bolt let go — thirteen ballast blocks were more than one bolt could swear to.', 'bad');
    } else if (name === 'result') {
      // The repaired Heavy Reach, delivered: gantry lift, swing, set-down.
      loadContract(2);
      const bp = Parts.emptyBlueprint();
      bp.links.push({ kind: 'winch', a: 'gantry', b: 'crate', aLocal: { x: -2.6, y: -0.12 }, bLocal: { x: 0, y: 0.35 } });
      bp.links.push({ kind: 'winch', a: 'postM', b: 'crate', aLocal: { x: 0, y: 0.2 }, bLocal: { x: 0.3, y: 0.3 } });
      S.blueprint = bp;
      startRun();
      shotValidity();
      if (!stagingLegal()) return;
      S.zoom = 2.05;
      S.camPin = { x: 7.1, y: 4.2 };
      S.camX = S.camPin.x; S.camY = S.camPin.y;
      S.built.winches[1].mode = 'hold';
      let phase = 0, guard = 0;
      while (guard++ < 60 * 120 && S.mode === 'run') {
        stepRun(P.STEP);
        const p = S.built.crate.getPosition(), v = S.built.crate.getLinearVelocity();
        const [gantry, ledge] = S.built.winches;
        if (phase === 0 && p.y > 0.6) { ledge.mode = 'in'; phase = 1; }
        else if (phase === 1 && p.x > 10.85 && p.y > 1.15) { gantry.mode = 'out'; ledge.mode = 'out'; phase = 2; }
        else if (phase === 2) {
          let resting = false;
          for (let e = S.built.crate.getContactList(); e; e = e.next) {
            if (e.other === S.built.bodies.ledge && e.contact && e.contact.isTouching()) resting = true;
          }
          if (resting && Math.hypot(v.x, v.y) < 0.3) { gantry.mode = 'hold'; ledge.mode = 'hold'; phase = 3; }
        }
        if (phase === 1) gantry.mode = 'out';
      }
      // The delivered crate at rest: clear any landing squash left
      // over from the set-down so the proof frame shows the cargo's
      // true shape, the way it reads a second later anyway.
      S.squash = 0;
    }
    window.__twShot = name;
  }

  // ---- boot + loop -----------------------------------------------------------------------------------
  rebuild(); // title backdrop: contract 0's empty harbour
  const params = new URLSearchParams(location.search);
  if (params.get('shot')) {
    try { stageShot(params.get('shot')); } catch (e) { window.__twShotError = String(e && e.message || e); }
  }
  window.__tw = {
    state: () => ({
      screen: S.screen, mode: S.mode, contract: S.contract.id, cost: S.cost, hold: S.hold, runTime: S.runTime,
      parts: S.blueprint.parts.length, links: S.blueprint.links.length, help: S.showHelp, zoom: S.zoom,
    }),
    load: i => loadContract(i),
    run: () => startRun(),
    setBlueprint: bp => { S.blueprint = bp; rebuild(); },
    blueprint: () => JSON.parse(JSON.stringify(S.blueprint)),
    toScreen: (x, y) => ({ x: Render.sx(x), y: Render.sy(y) }),
  };

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    S.time += dt;
    if (S.screen === 'game' && S.mode === 'run' && !S.paused && !S.frozen) {
      accumulator += dt;
      while (accumulator >= P.STEP) { stepRun(P.STEP); accumulator -= P.STEP; if (S.mode !== 'run') { accumulator = 0; break; } }
      senseEffects(dt);
    }
    updateEffects(dt);
    // Camera: zoomed out it frames the whole basin; zoomed in it
    // eases after the crate, clamped so the view stays in the world.
    {
      let tx = 0, ty = 0.79;
      if (S.camPin) { tx = S.camPin.x; ty = S.camPin.y; }
      else if (S.screen === 'game' && S.zoom > 1.01 && S.built && S.built.crate) {
        const cp = S.built.crate.getPosition();
        tx = cp.x; ty = cp.y + 0.6;
      }
      const scale = S.screen === 'game' ? 31 * S.zoom : 31;
      const hw = (1085 / 2) / scale, hh = (596 / 2) / scale;
      tx = Math.max(-17.5 + hw, Math.min(17.5 - hw, tx));
      ty = Math.max(-8.2 + hh, Math.min(10.4 - hh, ty));
      S.camX += (tx - S.camX) * 0.07;
      S.camY += (ty - S.camY) * 0.07;
      Render.setView(scale, S.camX, S.camY);
    }
    Render.draw(ctx, S);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
