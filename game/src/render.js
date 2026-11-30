'use strict';
/*
 * render.js — TIDEWRIGHT's canvas renderer. Everything the player sees
 * is drawn here, in the harbour's own palette: ink slate, sea teal,
 * timber brown, cargo ochre, hardware grey, paper cream — and one
 * signal red-orange kept for the goal and for danger, never decoration.
 *
 * Materials are procedural recipes, not images: timber gets sinusoidal
 * grain, steel a gradient with rivets, floats a striped band with draft
 * ticks, the crate a framed stencil mark. The water is drawn over the
 * world, so whatever is submerged is tinted by being seen through it.
 */

(function (global) {
  const W = 1280, H = 720;
  // Camera: a scale and the world point held at the field's centre.
  // At the default view this reproduces the original fixed framing
  // exactly (31 px/m, basin centre); zooming raises the scale and the
  // game eases the centre after the crate.
  let SCALE = 31;                         // pixels per metre
  let CAMX = 0, CAMY = 0.79;              // world point at field centre
  const CXS = 692.5, CYS = 352;           // field centre, screen px
  const FIELD = { x: 150, y: 54, w: 1085, h: 596 };

  function setView(scale, camX, camY) { SCALE = scale; CAMX = camX; CAMY = camY; }

  const COL = {
    ink: '#1d2a33', inkDeep: '#101a20', paper: '#f3e9d2', paperDim: '#cdbfa3',
    sea: '#2e7d92', seaDeep: '#14586b', seaLight: '#57b6c9',
    timber: '#b07a3f', timberDark: '#7d5527', steel: '#8fa3ae', steelDark: '#5b6c76',
    floatBody: '#f4b63f', floatStripe: '#d84f26', ballast: '#3a4147',
    crate: '#96602a', crateDark: '#6e4520', accent: '#ff4d2e',
    good: '#7fc76a', warn: '#f0b23e', stone: '#6f7a80', stoneDark: '#4c565d',
  };

  function sx(wx) { return CXS + (wx - CAMX) * SCALE; }
  function sy(wy) { return CYS + (CAMY - wy) * SCALE; }
  function toWorld(px, py) { return { x: CAMX + (px - CXS) / SCALE, y: CAMY - (py - CYS) / SCALE }; }

  function rect(ctx, x, y, w, h, fill) {
    ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
  }
  function text(ctx, str, x, y, font, colour, align) {
    ctx.font = font; ctx.fillStyle = colour; ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle'; ctx.fillText(str, x, y);
  }

  // ---- background ---------------------------------------------------------
  function drawBackground(ctx, S) {
    const g = ctx.createLinearGradient(0, FIELD.y, 0, FIELD.y + FIELD.h);
    g.addColorStop(0, '#2c4a5e'); g.addColorStop(0.55, '#49697a'); g.addColorStop(1, '#5d7f8c');
    ctx.fillStyle = g;
    ctx.fillRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);
    // Low sun glow, left of the right quay.
    const sun = ctx.createRadialGradient(sx(9), sy(4.4), 8, sx(9), sy(4.4), 210);
    sun.addColorStop(0, 'rgba(255,196,110,0.5)'); sun.addColorStop(1, 'rgba(255,196,110,0)');
    ctx.fillStyle = sun; ctx.fillRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);
    ctx.fillStyle = 'rgba(255,214,140,0.85)';
    ctx.beginPath(); ctx.arc(sx(9), sy(4.4), 17, 0, Math.PI * 2); ctx.fill();
    // Distant port silhouette: cranes, sheds, a lighthouse — one flat band.
    ctx.fillStyle = 'rgba(24,42,54,0.55)';
    const base = sy(2.2);
    ctx.beginPath();
    ctx.moveTo(FIELD.x, base);
    const sil = [
      [FIELD.x, base], [sx(-16.5), base], [sx(-16.5), sy(4.6)], [sx(-14.8), sy(4.6)], [sx(-14.8), sy(3.4)],
      [sx(-13.9), sy(3.4)], [sx(-13.9), sy(6.8)], [sx(-13.55), sy(6.8)], [sx(-13.55), sy(5.2)], [sx(-10.6), sy(5.2)],
      [sx(-10.6), sy(6.8)], [sx(-10.25), sy(6.8)], [sx(-10.25), sy(3.6)], [sx(-8.2), sy(3.6)], [sx(-8.2), sy(4.4)],
      [sx(-5.4), sy(4.4)], [sx(-5.4), sy(3.2)], [sx(-1.5), sy(3.2)], [sx(-1.5), sy(4.9)], [sx(1.8), sy(4.9)],
      [sx(1.8), sy(3.4)], [sx(5.6), sy(3.4)], [sx(5.6), sy(5.6)], [sx(5.95), sy(5.6)], [sx(5.95), sy(7.6)],
      [sx(6.35), sy(7.6)], [sx(6.35), sy(5.6)], [sx(6.7), sy(5.6)], [sx(6.7), sy(3.0)], [sx(17.5), sy(3.0)],
      [sx(17.5), base],
    ];
    for (const p of sil) ctx.lineTo(p[0], p[1]);
    ctx.closePath(); ctx.fill();
    // Lighthouse lamp.
    ctx.fillStyle = 'rgba(255,230,160,0.9)';
    ctx.fillRect(sx(5.98), sy(7.35), sx(6.32) - sx(5.98), sy(7.6) - sy(7.35));
    // The far quay wall the skyline stands on: a dark band running the
    // basin's width, so the horizon is land meeting water, not a shelf.
    ctx.fillStyle = 'rgba(20,36,46,0.5)';
    ctx.fillRect(FIELD.x, sy(2.2), FIELD.w, sy(0.3) - sy(2.2));
    ctx.fillStyle = 'rgba(230,240,244,0.14)';
    ctx.fillRect(FIELD.x, sy(2.2), FIELD.w, 2);
  }

  // ---- statics --------------------------------------------------------------
  function drawStatic(ctx, body) {
    const ud = body.getUserData() || {};
    const f = body.getFixtureList();
    if (!f) return;
    const shape = f.getShape();
    if (shape.getType() !== 'polygon') return;
    const pts = shape.m_vertices.map(v => body.getWorldPoint(v));
    const xs = pts.map(p => sx(p.x)), ys = pts.map(p => sy(p.y));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const isPost = String(ud.kind).indexOf('post') === 0;
    if (isPost) {
      rect(ctx, x0, y0, x1 - x0, y1 - y0, COL.timberDark);
      rect(ctx, x0, y0, x1 - x0, 4, COL.timber);
      ctx.fillStyle = COL.ink;
      ctx.beginPath(); ctx.arc((x0 + x1) / 2, y0 + 8, 3, 0, Math.PI * 2); ctx.fill();
      return;
    }
    // Stone: quay, plinth, ledge.
    rect(ctx, x0, y0, x1 - x0, y1 - y0, COL.stone);
    rect(ctx, x0, y0, x1 - x0, 5, '#8b979e');
    ctx.strokeStyle = 'rgba(20,30,36,0.35)'; ctx.lineWidth = 1;
    const bw = 46;
    for (let x = x0 + bw; x < x1; x += bw) { ctx.beginPath(); ctx.moveTo(x, y0 + 5); ctx.lineTo(x, y1); ctx.stroke(); }
    for (let y = y0 + 34; y < y1; y += 34) { ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); }
    // Waterline staining.
    ctx.fillStyle = 'rgba(18,50,58,0.35)';
    ctx.fillRect(x0, Math.min(y1, sy(0.4)), x1 - x0, Math.max(0, y1 - sy(0.4)));
    // Bollards on quay tops.
    if (ud.kind === 'quayL' || ud.kind === 'quayR') {
      ctx.fillStyle = COL.inkDeep;
      for (let x = x0 + 26; x < x1 - 10; x += 92) ctx.fillRect(x, y0 - 9, 10, 9);
    }
  }

  // ---- parts ------------------------------------------------------------------
  function partPath(ctx, body) {
    const f = body.getFixtureList();
    const shape = f.getShape();
    const pts = shape.m_vertices.map(v => body.getWorldPoint(v));
    ctx.beginPath();
    pts.forEach((p, i) => { const X = sx(p.x), Y = sy(p.y); if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); });
    ctx.closePath();
    return pts;
  }

  function drawPart(ctx, S, body) {
    const ud = body.getUserData() || {};
    const kind = ud.kind;
    const p = body.getPosition(), a = body.getAngle();
    const cx = sx(p.x), cy = sy(p.y);
    const f = body.getFixtureList();
    const hw = f.getShape().m_vertices[1].x, hh = -f.getShape().m_vertices[1].y;
    const wpx = hw * 2 * SCALE, hpx = hh * 2 * SCALE;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-a);
    if (kind === 'crate' && S.squash > 0.01) ctx.scale(1 + S.squash * 0.6, 1 - S.squash);
    const x = -wpx / 2, y = -hpx / 2;
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(16,26,32,0.85)';
    if (kind === 'timber') {
      rect(ctx, x, y, wpx, hpx, COL.timber);
      ctx.strokeRect(x, y, wpx, hpx);
      ctx.strokeStyle = 'rgba(90,58,20,0.5)'; ctx.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        const gy = y + (hpx * (i + 0.5)) / 3;
        ctx.moveTo(x + 3, gy);
        for (let gx = 3; gx < wpx - 3; gx += 9) ctx.lineTo(x + gx, gy + Math.sin(gx * 0.24 + i * 2.1) * 1.3);
        ctx.stroke();
      }
      ctx.fillStyle = COL.timberDark;
      ctx.fillRect(x, y, 4, hpx); ctx.fillRect(x + wpx - 4, y, 4, hpx);
    } else if (kind === 'steel') {
      const g = ctx.createLinearGradient(0, y, 0, y + hpx);
      g.addColorStop(0, '#aebfcc'); g.addColorStop(0.5, COL.steel); g.addColorStop(1, COL.steelDark);
      ctx.fillStyle = g; ctx.fillRect(x, y, wpx, hpx);
      ctx.strokeStyle = 'rgba(16,26,32,0.85)'; ctx.lineWidth = 2; ctx.strokeRect(x, y, wpx, hpx);
      ctx.fillStyle = 'rgba(30,42,50,0.8)';
      for (const rx of [x + 8, x + wpx - 8]) { ctx.beginPath(); ctx.arc(rx, 0, 2.2, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(x + 2, y + 2, wpx - 4, 2);
    } else if (kind === 'float') {
      rect(ctx, x, y, wpx, hpx, COL.floatBody);
      ctx.strokeRect(x, y, wpx, hpx);
      rect(ctx, x, y + hpx * 0.38, wpx, hpx * 0.24, COL.floatStripe);
      ctx.fillStyle = 'rgba(30,30,30,0.55)';
      for (let tx = x + 10; tx < x + wpx - 4; tx += 16) ctx.fillRect(tx, y + hpx - 6, 2, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fillRect(x + 2, y + 2, wpx - 4, 3);
    } else if (kind === 'ballast') {
      rect(ctx, x, y, wpx, hpx, COL.ballast);
      ctx.strokeRect(x, y, wpx, hpx);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 1;
      ctx.strokeRect(x + 4, y + 4, wpx - 8, hpx - 8);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
    } else if (kind === 'crate') {
      // A pale halo first: the crate is the cargo every contract is
      // about, and it must not lose to the floats around it.
      ctx.strokeStyle = 'rgba(243,233,210,0.45)'; ctx.lineWidth = 1.5;
      ctx.strokeRect(x - 2.5, y - 2.5, wpx + 5, hpx + 5);
      rect(ctx, x, y, wpx, hpx, S.contract && S.contract.heavy ? '#7a4a22' : COL.crate);
      ctx.strokeStyle = COL.crateDark; ctx.lineWidth = 3; ctx.strokeRect(x + 1, y + 1, wpx - 2, hpx - 2);
      ctx.strokeStyle = 'rgba(80,50,18,0.65)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y + hpx / 2); ctx.lineTo(x + wpx, y + hpx / 2); ctx.stroke();
      // Stencil diamond — the cargo mark.
      ctx.save();
      ctx.translate(0, 0); ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = 'rgba(243,233,210,0.85)'; ctx.lineWidth = 2;
      const d = Math.min(wpx, hpx) * 0.21;
      ctx.strokeRect(-d / 1.4, -d / 1.4, d * 1.4, d * 1.4);
      ctx.restore();
      if (S.contract && S.contract.heavy) {
        ctx.fillStyle = 'rgba(243,233,210,0.9)';
        ctx.font = '700 9px Verdana, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('HEAVY', 0, hpx / 2 - 8);
      }
    }
    ctx.restore();
    // Selection / hover outline.
    if (S.selection && S.selection.body === body) {
      ctx.save();
      partPath(ctx, body);
      ctx.strokeStyle = COL.paper; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.stroke();
      ctx.restore();
    }
  }

  // ---- links --------------------------------------------------------------------
  function drawCableLike(ctx, S, rec, isWinch) {
    const A = rec.joint.getAnchorA(), B = rec.joint.getAnchorB();
    const ax = sx(A.x), ay = sy(A.y), bx = sx(B.x), by = sy(B.y);
    const dist = Math.hypot(B.x - A.x, B.y - A.y);
    let maxLen = dist;
    if (!isWinch && rec.joint.getMaxLength) maxLen = rec.joint.getMaxLength();
    if (isWinch && rec.winch) maxLen = rec.winch.target;
    const sag = Math.max(0, Math.min(0.7, (maxLen - dist) * 0.4));
    const mx = (ax + bx) / 2, my = (ay + by) / 2 + sag * SCALE;
    // A pale underlay first: a dark cable across dark water and a
    // dark skyline otherwise vanishes at judging size.
    ctx.strokeStyle = 'rgba(207,238,245,0.25)';
    ctx.lineWidth = isWinch ? 4.4 : 3.8;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
    ctx.strokeStyle = isWinch ? '#2b2b26' : 'rgba(43,43,38,0.9)';
    ctx.lineWidth = isWinch ? 2.4 : 1.8;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(mx, my, bx, by); ctx.stroke();
    if (isWinch) {
      // Drum at the A end + state tag. The spokes turn with the cable
      // on the drum: reeling in visibly winds the drum.
      ctx.save();
      ctx.translate(ax, ay);
      ctx.fillStyle = '#54432a'; ctx.strokeStyle = COL.inkDeep; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.save();
      if (rec.winch) ctx.rotate(-rec.winch.target * 1.5);
      ctx.strokeStyle = '#d8c9a3';
      ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(5, 0); ctx.moveTo(0, -5); ctx.lineTo(0, 5); ctx.stroke();
      ctx.restore();
      ctx.restore();
      if (S.mode === 'run' || S.mode === 'done') {
        const w = rec.winch;
        const label = w.stalled ? 'STALLED' : (w.mode === 'in' ? 'REEL' : w.mode === 'out' ? 'PAY OUT' : 'HOLD');
        const colour = w.stalled ? COL.accent : COL.paper;
        ctx.font = '700 9px Verdana, system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 8;
        ctx.fillStyle = 'rgba(13,20,24,0.78)';
        ctx.fillRect(ax - tw / 2, ay - 26, tw, 13);
        text(ctx, label, ax, ay - 19, '700 9px Verdana, system-ui, sans-serif', colour, 'center');
      }
    }
  }

  function drawBoltHinge(ctx, S, rec) {
    if (rec.spec.kind === 'bolt') {
      if (rec.bolt && rec.bolt.broken) return;
      // The marker sits between the two bodies it joins — the joint it
      // names — not at one body's centre.
      const pa = rec.bodyA.getPosition(), pb = rec.bodyB.getPosition();
      const x = sx((pa.x + pb.x) / 2), y = sy((pa.y + pb.y) / 2);
      let colour = '#cfd8dd';
      if (S.mode === 'run' && rec.bolt) {
        try {
          const r = rec.joint.getReactionForce(60);
          const ratio = Math.min(1, Math.hypot(r.x, r.y) / 130);
          colour = ratio > 0.75 ? COL.accent : ratio > 0.45 ? COL.warn : '#cfd8dd';
          if (rec.bolt.overTicks > 0) colour = COL.accent;
        } catch (e) { /* joint not solved yet in build mode */ }
      }
      ctx.fillStyle = colour;
      ctx.strokeStyle = COL.inkDeep; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = COL.inkDeep;
      ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 3, y); ctx.moveTo(x, y - 3); ctx.lineTo(x, y + 3); ctx.stroke();
    } else if (rec.spec.kind === 'hinge') {
      const A = rec.joint.getAnchorA();
      const x = sx(A.x), y = sy(A.y);
      ctx.fillStyle = '#e8e2cf'; ctx.strokeStyle = COL.inkDeep; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = COL.inkDeep;
      ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
    }
  }

  // ---- water ----------------------------------------------------------------------
  function drawWater(ctx, S) {
    const h = S.harbour;
    const wy = sy(h.waterY);
    if (wy < FIELD.y + FIELD.h) {
      const g = ctx.createLinearGradient(0, wy, 0, FIELD.y + FIELD.h);
      g.addColorStop(0, 'rgba(63,151,168,0.42)');
      g.addColorStop(0.25, 'rgba(38,110,130,0.5)');
      g.addColorStop(1, 'rgba(16,70,88,0.66)');
      ctx.fillStyle = g;
      ctx.fillRect(FIELD.x, wy, FIELD.w, FIELD.y + FIELD.h - wy);
      // Current streaks.
      if (Math.abs(h.currentX) > 0.06 && !S.reducedMotion) {
        ctx.strokeStyle = 'rgba(220,245,250,0.18)'; ctx.lineWidth = 1.5;
        const dir = Math.sign(h.currentX);
        for (let i = 0; i < 14; i++) {
          const px = FIELD.x + ((i * 173 + S.time * h.currentX * 60) % FIELD.w + FIELD.w) % FIELD.w;
          const py = wy + 14 + ((i * 67) % Math.max(20, FIELD.y + FIELD.h - wy - 26));
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + dir * 22, py); ctx.stroke();
        }
      }
      // Surface: two travelling sines + a bright crest line.
      ctx.beginPath();
      for (let x = FIELD.x; x <= FIELD.x + FIELD.w; x += 6) {
        const wxm = toWorld(x, 0).x;
        const yy = wy + Math.sin(wxm * 1.4 + S.time * 1.7) * 1.6 + Math.sin(wxm * 3.9 - S.time * 2.6) * 0.9;
        if (x === FIELD.x) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.strokeStyle = 'rgba(190,235,245,0.85)'; ctx.lineWidth = 2; ctx.stroke();
      // Sun glitter: a soft light pool on the water under the sun.
      const gl = ctx.createRadialGradient(sx(9), wy + 6, 4, sx(9), wy + 6, 150);
      gl.addColorStop(0, 'rgba(255,205,120,0.13)'); gl.addColorStop(1, 'rgba(255,205,120,0)');
      ctx.fillStyle = gl;
      ctx.fillRect(sx(9) - 150, wy, 300, Math.min(120, FIELD.y + FIELD.h - wy));
    }
    return wy;
  }

  // ---- UI ---------------------------------------------------------------------------
  function button(ctx, S, id, x, y, w, h, label, opts) {
    opts = opts || {};
    S.hit.push({ id, x, y, w, h });
    ctx.fillStyle = opts.active ? '#3d6a7d' : opts.danger ? '#7a3524' : 'rgba(23,38,46,0.92)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = opts.active ? COL.seaLight : 'rgba(205,191,163,0.5)';
    ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    text(ctx, label, x + w / 2, y + h / 2 + 0.5, opts.font || '700 12px Verdana, system-ui, sans-serif', opts.colour || COL.paper, 'center');
  }

  function drawToolbar(ctx, S) {
    rect(ctx, 0, 46, 142, H - 46, 'rgba(13,20,24,0.96)');
    text(ctx, 'TOOLS', 12, 62, '700 11px Verdana, system-ui, sans-serif', COL.paperDim);
    const tools = [
      ['timber', 'Timber', '1'], ['steel', 'Steel', '2'], ['float', 'Float', '2'], ['ballast', 'Ballast', '1'],
      ['bolt', 'Bolt', '1'], ['hinge', 'Hinge', '1'], ['cable', 'Cable', '1'], ['winch', 'Winch', '3'],
    ];
    let y = 74;
    for (const [id, label, cost] of tools) {
      const active = S.tool === id;
      S.hit.push({ id: 'tool:' + id, x: 8, y, w: 126, h: 40 });
      ctx.fillStyle = active ? '#3d6a7d' : 'rgba(35,54,64,0.9)';
      ctx.fillRect(8, y, 126, 40);
      ctx.strokeStyle = active ? COL.seaLight : 'rgba(205,191,163,0.35)';
      ctx.strokeRect(8.5, y + 0.5, 125, 39);
      // Mini icon.
      ctx.save(); ctx.translate(26, y + 20);
      ctx.fillStyle = COL.paper;
      if (id === 'timber') { ctx.fillStyle = COL.timber; ctx.fillRect(-13, -3, 26, 6); }
      else if (id === 'steel') { ctx.fillStyle = COL.steel; ctx.fillRect(-13, -3, 26, 6); }
      else if (id === 'float') { ctx.fillStyle = COL.floatBody; ctx.fillRect(-11, -6, 22, 12); ctx.fillStyle = COL.floatStripe; ctx.fillRect(-11, -1, 22, 4); }
      else if (id === 'ballast') { ctx.fillStyle = COL.ballast; ctx.fillRect(-7, -7, 14, 14); }
      else if (id === 'bolt') { ctx.fillStyle = '#cfd8dd'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill(); }
      else if (id === 'hinge') { ctx.fillStyle = '#e8e2cf'; ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = COL.ink; ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, Math.PI * 2); ctx.fill(); }
      else if (id === 'cable') { ctx.strokeStyle = '#d8c9a3'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-12, 4); ctx.quadraticCurveTo(0, -8, 12, 4); ctx.stroke(); }
      else if (id === 'winch') { ctx.fillStyle = '#54432a'; ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = '#d8c9a3'; ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(5, 0); ctx.stroke(); }
      ctx.restore();
      text(ctx, label, 48, y + 16, '700 12px Verdana, system-ui, sans-serif', COL.paper);
      text(ctx, 'cost ' + cost, 48, y + 31, '10px Verdana, system-ui, sans-serif', COL.paperDim);
      y += 46;
    }
    y += 4;
    for (const [id, label] of [['move', 'Move'], ['erase', 'Erase']]) {
      const active = S.tool === id;
      S.hit.push({ id: 'tool:' + id, x: 8, y, w: 126, h: 32 });
      ctx.fillStyle = active ? '#3d6a7d' : 'rgba(35,54,64,0.7)';
      ctx.fillRect(8, y, 126, 32);
      ctx.strokeStyle = 'rgba(205,191,163,0.3)'; ctx.strokeRect(8.5, y + 0.5, 125, 31);
      text(ctx, label, 71, y + 17, '700 11px Verdana, system-ui, sans-serif', COL.paper, 'center');
      y += 38;
    }
    text(ctx, 'R rotate · Del remove', 12, y + 12, '10px Verdana, system-ui, sans-serif', COL.paperDim);
    text(ctx, 'Ctrl+Z undo · H help', 12, y + 26, '10px Verdana, system-ui, sans-serif', COL.paperDim);
    text(ctx, '1–8 tools · V move · E erase', 12, y + 40, '10px Verdana, system-ui, sans-serif', COL.paperDim);
  }

  function drawTopBar(ctx, S) {
    rect(ctx, 0, 0, W, 46, 'rgba(13,20,24,0.97)');
    if (S.screen !== 'title') text(ctx, 'TIDEWRIGHT', 14, 23, '700 19px Georgia, "Times New Roman", serif', COL.paper);
    if (S.screen === 'game') {
      text(ctx, S.contract.name, 176, 17, '700 13px Georgia, "Times New Roman", serif', COL.paper);
      text(ctx, S.contract.goal, 176, 34, '11px Verdana, system-ui, sans-serif', COL.paperDim);
      // Timer + cost.
      if (S.contract.timeLimit) {
        const left = Math.max(0, S.contract.timeLimit - S.runTime);
        const mm = Math.floor(left / 60), ss = Math.floor(left % 60);
        text(ctx, (S.mode === 'run' ? 'TIME LEFT ' : 'TIME ') + mm + ':' + String(ss).padStart(2, '0'),
          1010, 23, '700 13px Verdana, system-ui, sans-serif', left < 20 && S.mode === 'run' ? COL.accent : COL.paper, 'right');
      }
      const cost = S.cost;
      let starStr = '';
      if (S.contract.par) {
        const stars = cost <= S.contract.par ? 3 : cost <= S.contract.par + 4 ? 2 : 1;
        starStr = '  ' + '★'.repeat(stars) + '☆'.repeat(3 - stars);
      }
      text(ctx, 'COST ' + cost + (S.contract.par ? ' / PAR ' + S.contract.par : '') + starStr,
        1196, 23, '700 12px Verdana, system-ui, sans-serif', COL.paper, 'right');
    }
    button(ctx, S, 'act:sound', 1200, 52, 34, 26, S.muted ? '✕♪' : '♪', { font: '700 13px Verdana, system-ui, sans-serif' });
    button(ctx, S, 'act:motion', 1158, 52, 34, 26, '≈', { font: '700 13px Verdana, system-ui, sans-serif', active: S.reducedMotion });
    button(ctx, S, 'act:help', 1116, 52, 34, 26, '?', { font: '700 13px Verdana, system-ui, sans-serif', active: S.showHelp });
    if (S.screen === 'game') {
      button(ctx, S, 'act:zoomin', 1074, 52, 34, 26, '+', { font: '700 14px Verdana, system-ui, sans-serif', active: S.zoom > 1.01 });
      button(ctx, S, 'act:zoomout', 1032, 52, 34, 26, '–', { font: '700 14px Verdana, system-ui, sans-serif', active: S.zoom <= 1.01 });
    }
  }

  function drawTideGauge(ctx, S) {
    const c = S.contract;
    const x = 1244, y0 = 120, y1 = 560;
    const map = wy => y1 - ((wy + 7) / 9.5) * (y1 - y0);
    rect(ctx, x, y0, 26, y1 - y0, 'rgba(13,20,24,0.72)');
    ctx.strokeStyle = 'rgba(205,191,163,0.4)'; ctx.strokeRect(x + 0.5, y0 + 0.5, 25, y1 - y0 - 1);
    const wy = S.harbour.waterY;
    ctx.fillStyle = 'rgba(87,182,201,0.75)';
    ctx.fillRect(x + 3, map(wy), 20, y1 - map(wy) - 2);
    // Tide range + zone markers.
    ctx.fillStyle = COL.paperDim;
    ctx.fillRect(x - 3, map(c.tide.to), 3, 2); ctx.fillRect(x - 3, map(c.tide.from), 3, 2);
    text(ctx, 'HI', x - 6, map(c.tide.to), '700 8px Verdana, system-ui, sans-serif', COL.paperDim, 'right');
    text(ctx, 'LO', x - 6, map(c.tide.from), '700 8px Verdana, system-ui, sans-serif', COL.paperDim, 'right');
    if (c.zone) {
      ctx.fillStyle = COL.accent;
      ctx.fillRect(x + 27, map(c.zone.y1), 3, Math.max(2, map(c.zone.y0) - map(c.zone.y1)));
    }
    const rising = S.waterTrend > 0.004, falling = S.waterTrend < -0.004;
    text(ctx, rising ? 'RISING' : falling ? 'FALLING' : 'SLACK', x + 13, y0 - 28, '700 9px Verdana, system-ui, sans-serif', rising || falling ? COL.seaLight : COL.paperDim, 'center');
    text(ctx, rising ? '▲' : falling ? '▼' : '◆', x + 13, y0 - 14, '12px Verdana, system-ui, sans-serif', COL.seaLight, 'center');
    text(ctx, 'TIDE', x + 13, y1 + 14, '700 9px Verdana, system-ui, sans-serif', COL.paperDim, 'center');
  }

  const WINCH_NAMES = { postR: 'FAR POST', postL: 'NEAR POST', postM: 'LEDGE POST', gantry: 'GANTRY', gpost: 'GANTRY POST', quayR: 'RIGHT QUAY', quayL: 'LEFT QUAY', ledge: 'LEDGE', plinth: 'PLINTH' };

  // One chip per rigged winch, under the top bar: the anchor's name,
  // its mode, and a click target that cycles the mode — the drum's
  // own control, reachable even when the drum itself is off-screen
  // at the far end of the basin.
  function drawWinchChips(ctx, S) {
    if (S.screen !== 'game' || S.mode !== 'run' || !S.built) return;
    const recs = S.built.links.filter(l => l.spec.kind === 'winch');
    let x = 152;
    recs.slice(0, 4).forEach((rec, i) => {
      const w = rec.winch;
      // Name the chip for the static anchor, whichever end it is on.
      const anchorId = WINCH_NAMES[rec.spec.a] ? rec.spec.a : (WINCH_NAMES[rec.spec.b] ? rec.spec.b : rec.spec.a);
      const name = WINCH_NAMES[anchorId] || String(anchorId).toUpperCase();
      const mode = w.mode === 'in' ? 'REELING IN' : w.mode === 'hold' ? 'HOLDING' : 'PAYING OUT';
      const label = '⚙ ' + name + ' · ' + mode + (w.stalled ? ' · STALLED' : '');
      button(ctx, S, 'winch:' + i, x, 52, 208, 26, label, { font: '700 10px Verdana, system-ui, sans-serif', active: w.mode === 'in' });
      x += 216;
    });
  }

  function drawBottomBar(ctx, S) {
    rect(ctx, 0, 656, W, 64, 'rgba(13,20,24,0.97)');
    const colours = { info: COL.paper, warn: COL.warn, bad: COL.accent, good: COL.good };
    text(ctx, S.message || '', 160, 678, '12px Verdana, system-ui, sans-serif', colours[S.messageKind || 'info']);
    text(ctx, S.subMessage || '', 160, 698, '10px Verdana, system-ui, sans-serif', COL.paperDim);
    if (S.screen === 'game') {
      button(ctx, S, 'act:contracts', 8, 668, 140, 40, '« CONTRACTS', { font: '700 11px Verdana, system-ui, sans-serif' });
      if (S.mode === 'build') {
        button(ctx, S, 'act:run', 1058, 668, 96, 40, '▶ RUN', { active: true });
        button(ctx, S, 'act:clear', 952, 668, 96, 40, 'CLEAR', {});
      } else if (S.mode === 'run') {
        button(ctx, S, 'act:pause', 1058, 668, 96, 40, S.paused ? '▶ RESUME' : '❚❚ PAUSE', {});
        button(ctx, S, 'act:reset', 952, 668, 96, 40, '⟲ RESET', { danger: true });
      } else if (S.mode === 'done') {
        button(ctx, S, 'act:edit', 1058, 668, 96, 40, '✎ EDIT', {});
        button(ctx, S, 'act:reset', 952, 668, 96, 40, '⟲ RESET', {});
      }
      if (S.contract.id === 'free-harbour' && S.mode === 'build') {
        button(ctx, S, 'act:export', 716, 668, 106, 40, 'EXPORT', {});
        button(ctx, S, 'act:import', 826, 668, 106, 40, 'IMPORT', {});
      }
      if (S.contract.id === 'free-harbour') {
        // The pontoon experiment lives on the field's edge: one
        // entry button in build mode, its phase controls while open.
        if (!S.exp && S.mode === 'build') {
          button(ctx, S, 'act:experiment', 1010, 608, 190, 36, '⚗ PONTOON TEST', { active: true });
        } else if (S.exp) {
          button(ctx, S, 'exp:exit', 810, 608, 190, 36, 'EXIT TEST', {});
          if (S.mode === 'build' && S.exp.phase === 'try') button(ctx, S, 'exp:load', 1010, 608, 190, 36, 'ADD THE LOAD »', { active: true });
          if (S.mode === 'build' && (S.exp.phase === 'loaded' || S.exp.phase === 'fix')) button(ctx, S, 'exp:fix', 1010, 608, 190, 36, 'USE THE LAB FIX', { active: true });
        }
      }
    }
  }

  // ---- overlays ---------------------------------------------------------------------
  function drawZone(ctx, S) {
    const z = S.contract.zone;
    if (!z) return;
    const x0 = sx(z.x0), x1 = sx(z.x1), y0 = sy(z.y1), y1 = sy(z.y0);
    ctx.fillStyle = 'rgba(255,77,46,0.13)';
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = S.hold > 0 ? COL.good : COL.accent;
    ctx.lineWidth = 2; ctx.setLineDash([8, 5]);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    text(ctx, 'DELIVERY', x0 + 8, y0 + 13, '700 11px Verdana, system-ui, sans-serif', COL.accent);
    if (S.hold > 0) {
      const frac = Math.min(1, S.hold / 2);
      ctx.fillStyle = 'rgba(13,20,24,0.8)';
      ctx.fillRect(x0 + 6, y1 - 20, 110, 14);
      ctx.fillStyle = COL.good;
      ctx.fillRect(x0 + 8, y1 - 18, 106 * frac, 10);
      text(ctx, 'HOLD ' + S.hold.toFixed(1) + 's', x0 + 61, y1 - 34, '700 10px Verdana, system-ui, sans-serif', COL.good, 'center');
    }
  }

  function drawTitle(ctx, S) {
    drawBackground(ctx, S);
    for (const key of Object.keys(S.built.bodies)) drawStatic(ctx, S.built.bodies[key]);
    for (const rec of S.built.links) if (rec.spec.kind === 'cable' || rec.spec.kind === 'winch') drawCableLike(ctx, S, rec, rec.spec.kind === 'winch');
    for (const key of Object.keys(S.built.bodies)) {
      const b = S.built.bodies[key];
      if (b.getType() === 'dynamic') drawPart(ctx, S, b);
    }
    drawWater(ctx, S);
    ctx.fillStyle = 'rgba(10,17,21,0.45)';
    ctx.fillRect(0, 0, W, H);
    text(ctx, 'TIDEWRIGHT', W / 2, 108, '700 64px Georgia, "Times New Roman", serif', COL.paper, 'center');
    text(ctx, 'the tide is the engine — build the machine that lets it work', W / 2, 152, 'italic 17px Georgia, "Times New Roman", serif', COL.paperDim, 'center');
    const cards = S.contracts;
    const cw = 264, gap = 18, total = cards.length * cw + (cards.length - 1) * gap;
    let x = (W - total) / 2;
    cards.forEach((c, i) => {
      const y = 216, hh = 300;
      S.hit.push({ id: 'contract:' + i, x, y, w: cw, h: hh });
      ctx.fillStyle = 'rgba(16,27,33,0.92)'; ctx.fillRect(x, y, cw, hh);
      ctx.strokeStyle = 'rgba(205,191,163,0.55)'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, hh - 1);
      text(ctx, c.id === 'free-harbour' ? 'FREE HARBOUR' : c.name.split('—')[0].trim().toUpperCase(), x + 18, y + 32, '700 15px Georgia, "Times New Roman", serif', COL.paper);
      text(ctx, c.id === 'free-harbour' ? '' : c.name.split('—')[1].trim(), x + 18, y + 54, 'italic 13px Georgia, "Times New Roman", serif', COL.seaLight);
      // Wrap the goal.
      ctx.font = '12px Verdana, system-ui, sans-serif'; ctx.fillStyle = COL.paperDim; ctx.textAlign = 'left';
      const words = c.goal.split(' ');
      let line = '', ly = y + 92;
      for (const w of words) {
        if (ctx.measureText(line + w).width > cw - 36) { ctx.fillText(line, x + 18, ly); ly += 17; line = ''; }
        line += w + ' ';
      }
      ctx.fillText(line, x + 18, ly);
      if (c.par) text(ctx, 'PAR COST ' + c.par, x + 18, y + hh - 64, '700 12px Verdana, system-ui, sans-serif', COL.paper);
      const best = S.best[c.id] || 0;
      text(ctx, c.id === 'free-harbour' ? 'no contract — open water' : best ? '★'.repeat(best) + '☆'.repeat(3 - best) : 'not yet delivered', x + 18, y + hh - 40, '13px Verdana, system-ui, sans-serif', best ? COL.warn : COL.paperDim);
      text(ctx, 'CLICK TO OPEN', x + cw / 2, y + hh - 14, '700 10px Verdana, system-ui, sans-serif', COL.seaLight, 'center');
      x += cw + gap;
    });
    text(ctx, 'Build frozen, then RUN and work the winches live.  M sound · arrows are not used — the mouse is the hand.', W / 2, 560, '12px Verdana, system-ui, sans-serif', COL.paperDim, 'center');
    text(ctx, 'Every contract here has been sailed by its own reference rig. Yours can differ — the tide does not mind.', W / 2, 584, 'italic 12px Georgia, "Times New Roman", serif', COL.paperDim, 'center');
  }

  function drawDone(ctx, S) {
    // A compact panel in the top-left, over open water: the world —
    // the machine and the ledge it delivered to — stays lit and
    // visible behind the verdict instead of being veiled by it.
    const x = 24, y = 64, w = 392, h = 208;
    ctx.fillStyle = 'rgba(16,27,33,0.94)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = S.result.failed ? COL.accent : COL.good; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    text(ctx, S.result.failed ? 'THE TIDE IS SPENT' : 'CONTRACT COMPLETE', x + 22, y + 40, '700 21px Georgia, \"Times New Roman\", serif', S.result.failed ? COL.accent : COL.paper);
    if (!S.result.failed) {
      const stars = S.result.stars;
      text(ctx, '★'.repeat(stars) + '☆'.repeat(3 - stars), x + 22, y + 76, '24px Verdana, system-ui, sans-serif', COL.warn);
      text(ctx, 'delivered in ' + S.result.time.toFixed(1) + 's · rig cost ' + S.result.cost + (S.contract.par ? ' · par ' + S.contract.par : ''),
        x + 22, y + 106, '12px Verdana, system-ui, sans-serif', COL.paperDim);
      text(ctx, S.result.stars === 3 ? 'Nothing wasted. The harbour approves.' : S.result.stars === 2 ? 'Delivered, with timber to spare next time.' : 'Delivered. A leaner rig earns more stars.',
        x + 22, y + 130, 'italic 12px Georgia, \"Times New Roman\", serif', COL.paperDim);
    } else {
      text(ctx, 'The crate never settled in the delivery zone.', x + 22, y + 82, '12px Verdana, system-ui, sans-serif', COL.paperDim);
      text(ctx, 'Reset keeps your blueprint exactly — change one thing.', x + 22, y + 106, 'italic 12px Georgia, \"Times New Roman\", serif', COL.paperDim);
    }
    if (!S.result.failed && S.contractIndex < 2) button(ctx, S, 'act:next', x + 22, y + h - 58, 160, 40, 'NEXT CONTRACT', { active: true });
    button(ctx, S, 'act:replay', x + (S.result.failed || S.contractIndex >= 2 ? 22 : 198), y + h - 58, 160, 40, 'RUN IT AGAIN', {});
    if (S.result.failed) button(ctx, S, 'act:edit', x + 198, y + h - 58, 160, 40, 'BACK TO BUILD', { active: true });
  }

  function drawHelp(ctx, S) {
    ctx.fillStyle = 'rgba(10,17,21,0.82)';
    ctx.fillRect(0, 0, W, H);
    const x = W / 2 - 300, y = 100, w = 600, h = 470;
    ctx.fillStyle = 'rgba(16,27,33,0.98)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(205,191,163,0.6)'; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    text(ctx, 'HOW THE HARBOUR WORKS', W / 2, y + 36, '700 19px Georgia, "Times New Roman", serif', COL.paper, 'center');
    const lines = [
      'BUILD, frozen: pick a tool, click the water to place it.',
      'Connectors (Bolt, Hinge, Cable, Winch) join two things:',
      'click the first, then the second. Bolts and hinges join',
      'things that touch. Cables and winches only ever pull.',
      'A winch is rated 75 N of hanging load — and the rating',
      'counts the whole assembly bolted to the load. Buoyancy',
      'counts too: a load the tide lifts is a load it can move.',
      '',
      'RUN: the tide schedule runs. Click a winch drum to cycle',
      'REEL → HOLD → PAY OUT. The crate must rest inside the',
      'delivery zone, slow, for a full unbroken 2 seconds.',
      '',
      'RESET restores your exact blueprint. Nothing is tidied.',
      '+ / − zoom: the camera follows the crate. « CONTRACTS',
      'in the corner takes you back to the contract cards.',
      'Watch bolt colour: amber is strain, red is about to go.',
    ];
    ctx.font = '13px Verdana, system-ui, sans-serif'; ctx.fillStyle = COL.paperDim; ctx.textAlign = 'left';
    lines.forEach((ln, i) => ctx.fillText(ln, x + 42, y + 78 + i * 21));
    button(ctx, S, 'act:help', x + w - 130, y + h - 56, 100, 36, 'CLOSE', { active: true });
  }

  // ---- main entry ---------------------------------------------------------------------
  function draw(ctx, S) {
    S.hit.length = 0;
    ctx.clearRect(0, 0, W, H);
    rect(ctx, 0, 0, W, H, COL.inkDeep);
    if (S.screen === 'title') {
      drawTitle(ctx, S);
      drawTopBar(ctx, S);
      if (S.showHelp) drawHelp(ctx, S);
      return;
    }
    // The world is clipped to the field: zoomed in, nothing may spill
    // over the toolbar or the gauge — those panels are drawn after.
    ctx.save();
    ctx.beginPath();
    ctx.rect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);
    ctx.clip();
    drawBackground(ctx, S);
    drawZone(ctx, S);
    // Statics first, then cables, then parts, then hardware.
    for (const key of Object.keys(S.built.bodies)) {
      const b = S.built.bodies[key];
      if (b.getType() === 'static') drawStatic(ctx, b);
    }
    for (const rec of S.built.links) {
      if (rec.spec.kind === 'cable') drawCableLike(ctx, S, rec, false);
      else if (rec.spec.kind === 'winch') drawCableLike(ctx, S, rec, true);
    }
    // Trails under the parts.
    if (!S.reducedMotion) {
      for (const [, pts] of S.trails) {
        if (pts.length < 2) continue;
        for (let i = 1; i < pts.length; i++) {
          ctx.strokeStyle = `rgba(230,245,250,${(i / pts.length) * 0.35})`;
          ctx.lineWidth = 1 + (i / pts.length) * 2.5;
          ctx.beginPath();
          ctx.moveTo(sx(pts[i - 1].x), sy(pts[i - 1].y));
          ctx.lineTo(sx(pts[i].x), sy(pts[i].y));
          ctx.stroke();
        }
      }
    }
    for (const key of Object.keys(S.built.bodies)) {
      const b = S.built.bodies[key];
      if (b.getType() === 'dynamic') drawPart(ctx, S, b);
    }
    for (const rec of S.built.links) {
      if (rec.spec.kind === 'bolt' || rec.spec.kind === 'hinge') drawBoltHinge(ctx, S, rec);
    }
    const wy = drawWater(ctx, S);
    // Zone border again over the water tint, plus effects.
    if (S.contract.zone) {
      const z = S.contract.zone;
      ctx.strokeStyle = S.hold > 0 ? COL.good : 'rgba(255,77,46,0.85)';
      ctx.lineWidth = 1.6; ctx.setLineDash([8, 5]);
      ctx.strokeRect(sx(z.x0), sy(z.y1), sx(z.x1) - sx(z.x0), sy(z.y0) - sy(z.y1));
      ctx.setLineDash([]);
    }
    for (const pt of S.particles) {
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.colour;
      ctx.fillRect(sx(pt.x) - pt.size / 2, sy(pt.y) - pt.size / 2, pt.size, pt.size);
    }
    ctx.globalAlpha = 1;
    for (const r of S.rings) {
      ctx.globalAlpha = Math.max(0, r.life / r.maxLife) * 0.7;
      ctx.strokeStyle = '#eaf7fb'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(sx(r.x), sy(r.y), r.r * SCALE, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // Ghost + pending connector (build mode).
    if (S.mode === 'build' && S.ghost) {
      const t = global.TIDEWRIGHT_PARTS.TOOLS[S.ghost.kind];
      if (t && t.type === 'part') {
        ctx.save();
        ctx.translate(sx(S.ghost.x), sy(S.ghost.y));
        ctx.rotate(-(S.ghost.angle || 0));
        ctx.globalAlpha = 0.55;
        rect(ctx, -t.w * SCALE / 2, -t.h * SCALE / 2, t.w * SCALE, t.h * SCALE, S.ghost.valid ? COL.good : COL.accent);
        ctx.restore();
      }
    }
    if (S.pendingLink) {
      ctx.strokeStyle = COL.paper; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(sx(S.pendingLink.point.x), sy(S.pendingLink.point.y));
      ctx.lineTo(S.mouse.sx, S.mouse.sy);
      ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = COL.paper;
      ctx.beginPath(); ctx.arc(sx(S.pendingLink.point.x), sy(S.pendingLink.point.y), 4, 0, Math.PI * 2); ctx.fill();
    }
    if (S.paused && !S.noVeil) {
      ctx.fillStyle = 'rgba(10,17,21,0.4)';
      ctx.fillRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);
      text(ctx, 'PAUSED', W / 2, 300, '700 34px Georgia, "Times New Roman", serif', COL.paper, 'center');
    }
    ctx.restore();
    drawToolbar(ctx, S);
    drawTopBar(ctx, S);
    drawWinchChips(ctx, S);
    drawTideGauge(ctx, S);
    drawBottomBar(ctx, S);
    if (S.mode === 'done') drawDone(ctx, S);
    if (S.showHelp) drawHelp(ctx, S);
    void wy;
  }

  const api = { draw, sx, sy, toWorld, setView, COL, FIELD, get SCALE() { return SCALE; } };
  global.TIDEWRIGHT_RENDER = api;
})(typeof window !== 'undefined' ? window : globalThis);
