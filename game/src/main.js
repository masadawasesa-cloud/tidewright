'use strict';
/*
 * main.js — TIDEWRIGHT's state machine and game loop.
 *
 * Screens: title → build (frozen) → run (the tide schedule runs, winches
 * are live) → done. The world is always rebuilt from the blueprint data,
 * never patched, so Reset means the same thing everywhere: your exact
 * design, again. The success rule is the one the reference rigs were
 * tested against: crate centre in the zone, slower than 0.2 m/s and
 * 0.3 rad/s, held for a full two seconds.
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
    runTime: 0, hold: 0, cost: 0,
    trails: new Map(), particles: [], rings: [],
    squash: 0, waterTrend: 0,
    reducedMotion: false, muted: Audio.isMuted(),
    showHelp: false, result: null,
    hit: [], best, time: 0,
  };
  try { S.reducedMotion = localStorage.getItem('tw-motion') === '1' || window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }

  // ---- persistence ---------------------------------------------------------
  function save() {
    try { localStorage.setItem('tw-bp-' + S.contract.id, JSON.stringify(S.blueprint)); } catch (e) { /* ignore */ }
  }
  function loadSaved(id) {
    try {
      const raw = localStorage.getItem('tw-bp-' + id);
      if (raw) { const bp = JSON.parse(raw); if (bp && bp.parts && bp.links) return bp; }
    } catch (e) { /* ignore */ }
    return Parts.emptyBlueprint();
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
    S.pendingLink = null; S.selection = null;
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
    S.contractIndex = i;
    S.contract = Contracts[i];
    S.blueprint = loadSaved(S.contract.id);
    undoStack.length = 0; redoStack.length = 0;
    S.mode = 'build'; S.paused = false; S.result = null; S.hold = 0; S.runTime = 0;
    S.pendingLink = null; S.selection = null;
    rebuild();
    S.screen = 'game';
    setMessage(S.contract.goal, 'info', S.contract.hint);
  }

  function startRun() {
    rebuild();
    S.mode = 'run'; S.paused = false; S.runTime = 0; S.hold = 0; S.result = null;
    setMessage('The tide is running. Click a winch drum to reel, hold, or pay out.', 'info',
      S.contract.id === 'free-harbour' ? 'Free harbour — no clock, no zone. Reset when you are done.' : S.contract.hint);
    Audio.click();
  }

  function resetToBuild() {
    S.mode = 'build'; S.paused = false; S.result = null; S.hold = 0; S.runTime = 0;
    rebuild();
    setMessage('Back on the slipway — your blueprint, exactly as you left it.', 'info', S.contract.hint);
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

    // Success: the tested rule.
    const c = S.contract;
    if (c.zone) {
      const crate = S.built.crate;
      const p = crate.getPosition(), v = crate.getLinearVelocity();
      const inside = p.x >= c.zone.x0 && p.x <= c.zone.x1 && p.y >= c.zone.y0 && p.y <= c.zone.y1;
      const calm = Math.hypot(v.x, v.y) < 0.2 && Math.abs(crate.getAngularVelocity()) < 0.3;
      if (inside && calm) {
        S.hold += dt;
        if (S.hold >= 2) { finishRun(false); return; }
      } else {
        S.hold = Math.max(0, S.hold - dt);
      }
      if (c.timeLimit && S.runTime > c.timeLimit) { finishRun(true); return; }
    }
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
    switch (id) {
      case 'act:run': startRun(); break;
      case 'act:reset': resetToBuild(); Audio.click(); break;
      case 'act:edit': resetToBuild(); Audio.click(); break;
      case 'act:pause': S.paused = !S.paused; Audio.click(); break;
      case 'act:clear':
        pushUndo(); S.blueprint = Parts.emptyBlueprint(); afterBlueprintChange('Slipway cleared.'); break;
      case 'act:next': loadContract(Math.min(2, S.contractIndex + 1)); break;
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
    const pos = canvasPos(ev);
    S.mouse.sx = pos.x; S.mouse.sy = pos.y;
    const w = Render.toWorld(pos.x, pos.y);
    S.mouse.wx = w.x; S.mouse.wy = w.y;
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
    if (S.showHelp) { S.showHelp = false; return; }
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
  canvas.addEventListener('pointerup', () => { if (S.mode === 'build') Editor.pointerUp(S); });
  canvas.addEventListener('contextmenu', ev => ev.preventDefault());
  document.getElementById('importFile').addEventListener('change', ev => {
    const file = ev.target.files[0];
    if (!file) return;
    file.text().then(txt => {
      try {
        const bp = JSON.parse(txt);
        if (!bp || !Array.isArray(bp.parts) || !Array.isArray(bp.links)) throw new Error('shape');
        pushUndo();
        S.blueprint = bp;
        afterBlueprintChange('Blueprint imported.');
      } catch (e) {
        setMessage('That file is not a TIDEWRIGHT blueprint.', 'bad');
      }
    });
    ev.target.value = '';
  });

  window.addEventListener('keydown', ev => {
    if (ev.key === 'm' || ev.key === 'M') { Audio.unlock(); S.muted = Audio.toggleMute(); return; }
    if (S.screen !== 'game') return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') { ev.preventDefault(); redo(); return; }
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
      { x: c.x - 0.95, y: c.y + 0.05 }, { x: c.x + 0.95, y: c.y + 0.05 }, { x: c.x, y: c.y + 0.68 },
    ];
    for (const s of spots) {
      const id = 'p' + bp.nextId++;
      bp.parts.push({ id, kind: 'float', x: s.x, y: s.y, angle: 0 });
      bp.links.push({ kind: 'bolt', a: 'crate', b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
    }
    return bp;
  }
  function stageShot(name) {
    if (name === 'cover') {
      loadContract(0);
      S.blueprint = collarBlueprint(S.contract);
      startRun();
      let guard = 0;
      while (guard++ < 60 * 45) {
        stepRun(P.STEP);
        const p = S.built.crate.getPosition();
        if (S.harbour.waterY > 0.3 && p.x > 4.2) break;
      }
      S.frozen = true;
      setMessage(S.contract.goal, 'info', 'Mid-lift on the flood — the raft is doing the carrying.');
    } else if (name === 'build') {
      loadContract(1);
      S.blueprint = collarBlueprint(S.contract);
      S.blueprint.links.push({ kind: 'winch', a: 'postR', b: 'crate', aLocal: { x: 0, y: 0.2 }, bLocal: { x: 0.3, y: 0.3 } });
      rebuild(); S.cost = Parts.blueprintCost(S.blueprint);
      S.tool = 'winch';
      S.mouse.wx = -2; S.mouse.wy = -3.4;
      S.selection = { body: S.built.bodies.crate };
      setMessage('Rig the winch from the far post — the ebb will not wait.', 'info', S.contract.hint);
    } else if (name === 'stress') {
      loadContract(1);
      // An honest overload: one bolt at the post carries a timber beam and
      // a chain of thirteen ballast blocks — about 136 N through a bolt
      // rated at 130. It lets go almost at once, and keeps letting go.
      const bp = Parts.emptyBlueprint();
      const beamId = 'p' + bp.nextId++;
      bp.parts.push({ id: beamId, kind: 'timber', x: 12.4, y: 2.0, angle: 0 });
      bp.links.push({ kind: 'bolt', a: 'postR', b: beamId, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
      let prev = beamId;
      for (let i = 0; i < 13; i++) {
        const id = 'p' + bp.nextId++;
        bp.parts.push({ id, kind: 'ballast', x: 11.9, y: 1.3 - i * 0.58, angle: 0 });
        bp.links.push({ kind: 'bolt', a: prev, b: id, aLocal: { x: 0, y: 0 }, bLocal: { x: 0, y: 0 } });
        prev = id;
      }
      S.blueprint = bp;
      startRun();
      let guard = 0;
      while (guard++ < 60 * 20 && S.harbour.brokenBolts.length === 0) stepRun(P.STEP);
      for (let i = 0; i < 30; i++) stepRun(P.STEP);
      S.frozen = true;
      setMessage('A bolt let go — thirteen ballast blocks were more than one bolt could swear to.', 'bad');
    } else if (name === 'result') {
      loadContract(0);
      S.blueprint = collarBlueprint(S.contract);
      startRun();
      let guard = 0;
      while (guard++ < 60 * 60 && S.mode === 'run') stepRun(P.STEP);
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
    state: () => ({ screen: S.screen, mode: S.mode, contract: S.contract.id, cost: S.cost, hold: S.hold, runTime: S.runTime }),
    load: i => loadContract(i),
    run: () => startRun(),
    setBlueprint: bp => { S.blueprint = bp; rebuild(); },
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
    Render.draw(ctx, S);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
