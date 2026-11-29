'use strict';
/*
 * editor.js — TIDEWRIGHT's build-mode hands.
 *
 * The editor works on the blueprint, never directly on bodies: every
 * mutation snapshots for undo, changes the data, and asks main to
 * rebuild the world from it. That is what makes Reset exact and undo
 * trivially honest. Moving or rotating a part removes its links —
 * anchors and hinge pivots are recorded against a pose, and a connector
 * that quietly kept a stale pose would be a lie.
 */

(function (global) {
  const Parts = global.TIDEWRIGHT_PARTS;
  const Render = global.TIDEWRIGHT_RENDER;

  function bodyBox(body) {
    const f = body.getFixtureList();
    const shape = f.getShape();
    const v = shape.m_vertices;
    return { hw: Math.abs(v[1].x), hh: Math.abs(v[1].y) };
  }
  function toLocal(body, wx, wy) {
    const p = body.getPosition(), a = body.getAngle();
    const dx = wx - p.x, dy = wy - p.y;
    const c = Math.cos(-a), s = Math.sin(-a);
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  }
  function pointInBody(body, wx, wy) {
    const l = toLocal(body, wx, wy);
    const { hw, hh } = bodyBox(body);
    return Math.abs(l.x) <= hw && Math.abs(l.y) <= hh;
  }
  function aabb(body) {
    const p = body.getPosition();
    const { hw, hh } = bodyBox(body);
    const a = Math.abs(body.getAngle());
    const ex = hw * Math.abs(Math.cos(a)) + hh * Math.abs(Math.sin(a));
    const ey = hw * Math.abs(Math.sin(a)) + hh * Math.abs(Math.cos(a));
    return { x0: p.x - ex, x1: p.x + ex, y0: p.y - ey, y1: p.y + ey };
  }
  function aabbGap(a, b) {
    const dx = Math.max(0, Math.max(a.x0 - b.x1, b.x0 - a.x1));
    const dy = Math.max(0, Math.max(a.y0 - b.y1, b.y0 - a.y1));
    return Math.hypot(dx, dy);
  }

  function pickBody(S, wx, wy) {
    // Player parts and the crate first, then statics.
    const keys = Object.keys(S.built.bodies);
    const ordered = keys.filter(k => S.built.bodies[k].getType() === 'dynamic')
      .concat(keys.filter(k => S.built.bodies[k].getType() === 'static'));
    for (const key of ordered) {
      if (pointInBody(S.built.bodies[key], wx, wy)) return key;
    }
    return null;
  }

  // One geometry validator for spawn, drag and rotate: the ghost box
  // is the part's ROTATED extents, and the part being moved is ignored
  // (it is allowed to overlap its own previous pose).
  function placementValid(S, kind, x, y, angle, ignoreId) {
    const t = Parts.TOOLS[kind];
    if (x < -16.9 || x > 16.9 || y < -8.2 || y > 10.0) return false;
    const a = angle || 0;
    const ex = (t.w / 2) * Math.abs(Math.cos(a)) + (t.h / 2) * Math.abs(Math.sin(a));
    const ey = (t.w / 2) * Math.abs(Math.sin(a)) + (t.h / 2) * Math.abs(Math.cos(a));
    if (y - ey < S.contract.floorY + 0.02) return false;
    const ghost = { x0: x - ex, x1: x + ex, y0: y - ey, y1: y + ey };
    for (const key of Object.keys(S.built.bodies)) {
      if (key === ignoreId) continue;
      const b = S.built.bodies[key];
      if (aabbGap(ghost, aabb(b)) <= 0.001) {
        // Overlap: allowed only as a resting touch, not a deep interpenetration.
        const bb = aabb(b);
        const ox = Math.min(ghost.x1, bb.x1) - Math.max(ghost.x0, bb.x0);
        const oy = Math.min(ghost.y1, bb.y1) - Math.max(ghost.y0, bb.y0);
        if (ox > 0.05 && oy > 0.05) return false;
      }
    }
    return true;
  }

  function removeLinksTouching(S, partId) {
    const before = S.blueprint.links.length;
    S.blueprint.links = S.blueprint.links.filter(l => l.a !== partId && l.b !== partId);
    return before - S.blueprint.links.length;
  }

  function createEditor() {
    const ed = { drag: null };

    ed.updateGhost = function (S) {
      const t = Parts.TOOLS[S.tool];
      if (S.mode !== 'build' || !t || t.type !== 'part') { S.ghost = null; return; }
      const x = Math.round(S.mouse.wx * 4) / 4, y = Math.round(S.mouse.wy * 4) / 4;
      S.ghost = { kind: S.tool, x, y, angle: S.ghostAngle || 0, valid: placementValid(S, S.tool, x, y, S.ghostAngle || 0) };
    };

    ed.pointerDown = function (S, wx, wy) {
      const A = global.TIDEWRIGHT_AUDIO;
      const t = Parts.TOOLS[S.tool];
      if (S.tool === 'erase') {
        // Links first (thin targets), then parts.
        for (let i = S.built.links.length - 1; i >= 0; i--) {
          const rec = S.built.links[i];
          const a = rec.joint.getAnchorA(), b = rec.joint.getAnchorB();
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          if (Math.hypot(wx - mx, wy - my) < 0.45 || Math.hypot(wx - b.x, wy - b.y) < 0.35) {
            S.pushUndo();
            S.blueprint.links.splice(S.blueprint.links.indexOf(rec.spec), 1);
            S.setMessage('Connector removed.', 'info');
            A.erase(); S.rebuild(); return true;
          }
        }
        const key = pickBody(S, wx, wy);
        if (key && key !== 'crate' && S.built.bodies[key].getType() === 'dynamic') {
          S.pushUndo();
          S.blueprint.parts = S.blueprint.parts.filter(p => p.id !== key);
          removeLinksTouching(S, key);
          S.setMessage('Part removed.', 'info');
          A.erase(); S.rebuild(); return true;
        }
        return false;
      }
      if (S.tool === 'move') {
        const key = pickBody(S, wx, wy);
        if (key && S.built.bodies[key].getType() === 'dynamic' && key !== 'crate') {
          const part = S.blueprint.parts.find(p => p.id === key);
          if (part) {
            S.pushUndo();
            ed.drag = { id: key, dx: part.x - wx, dy: part.y - wy, moved: false };
            S.selection = { body: S.built.bodies[key], partId: key };
            return true;
          }
        }
        S.selection = null;
        return false;
      }
      if (t && t.type === 'part') {
        if (S.blueprint.parts.length >= Parts.MAX_PARTS) {
          S.setMessage('The slipway is full — ' + Parts.MAX_PARTS + ' parts is the harbour limit.', 'warn');
          return false;
        }
        ed.updateGhost(S);
        if (S.ghost && S.ghost.valid) {
          S.pushUndo();
          const id = 'p' + S.blueprint.nextId++;
          S.blueprint.parts.push({ id, kind: S.tool, x: S.ghost.x, y: S.ghost.y, angle: S.ghost.angle });
          S.setMessage(Parts.TOOLS[S.tool].label + ' placed. Right-click or Erase takes it back.', 'info');
          A.place(); S.rebuild();
          return true;
        }
        S.setMessage('No room there — parts cannot start inside stone or each other.', 'warn');
        return false;
      }
      if (t && t.type === 'link') {
        const key = pickBody(S, wx, wy);
        if (!S.pendingLink) {
          if (!key) { S.setMessage('Click the first thing to join.', 'info'); return false; }
          const body = S.built.bodies[key];
          S.pendingLink = { key, point: { x: wx, y: wy }, local: toLocal(body, wx, wy) };
          S.setMessage(Parts.TOOLS[S.tool].label + ': now click the second thing.', 'info');
          A.click();
          return true;
        }
        if (!key || key === S.pendingLink.key) {
          S.pendingLink = null;
          S.setMessage('Connector cancelled.', 'info');
          return true;
        }
        const bodyB = S.built.bodies[key];
        const localB = toLocal(bodyB, wx, wy);
        if (S.tool === 'bolt' || S.tool === 'hinge') {
          // A rigid connector joins things that actually touch — a
          // small tolerance for a resting contact, not an air gap.
          const gap = aabbGap(aabb(S.built.bodies[S.pendingLink.key]), aabb(bodyB));
          if (gap > 0.35) {
            S.setMessage((S.tool === 'bolt'
              ? 'A bolt freezes the pose where two things touch — these are too far apart.'
              : 'A hinge pins two things that touch — these are too far apart.'), 'warn');
            S.pendingLink = null;
            return false;
          }
        }
        if (S.blueprint.links.length >= Parts.MAX_LINKS) {
          S.setMessage('Connector limit reached — ' + Parts.MAX_LINKS + ' is the harbour limit.', 'warn');
          S.pendingLink = null;
          return false;
        }
        S.pushUndo();
        const link = { kind: S.tool, a: S.pendingLink.key, b: key, aLocal: S.pendingLink.local, bLocal: localB };
        if (S.tool === 'hinge') link.pivot = { x: S.pendingLink.point.x, y: S.pendingLink.point.y };
        S.blueprint.links.push(link);
        S.setMessage(Parts.TOOLS[S.tool].label + ' fitted.', 'good');
        S.pendingLink = null;
        A.link(); S.rebuild();
        return true;
      }
      return false;
    };

    ed.pointerMove = function (S, wx, wy) {
      if (ed.drag) {
        const part = S.blueprint.parts.find(p => p.id === ed.drag.id);
        if (part) {
          const nx = Math.round((wx + ed.drag.dx) * 20) / 20;
          const ny = Math.round((wy + ed.drag.dy) * 20) / 20;
          // A drag may not push a part into stone or another part: an
          // invalid target simply does not take — the part stays at
          // its last valid pose instead of starting the run embedded.
          if ((nx !== part.x || ny !== part.y) &&
              placementValid(S, part.kind, nx, ny, part.angle || 0, part.id)) {
            part.x = nx; part.y = ny;
            if (!ed.drag.moved) {
              const n = removeLinksTouching(S, ed.drag.id);
              if (n) S.setMessage('Moving a part removes its connectors — their anchors belonged to the old pose.', 'warn');
              ed.drag.moved = true;
            }
            S.rebuild();
          }
        }
        return;
      }
      ed.updateGhost(S);
    };

    ed.pointerUp = function (S) {
      if (ed.drag) { ed.drag = null; S.save(); }
    };
    ed.clearDrag = function () { ed.drag = null; };

    ed.rotateSelected = function (S, dir) {
      const A = global.TIDEWRIGHT_AUDIO;
      if (S.selection && S.selection.partId) {
        const part = S.blueprint.parts.find(p => p.id === S.selection.partId);
        if (part) {
          const next = (part.angle || 0) + dir * Math.PI / 12;
          if (!placementValid(S, part.kind, part.x, part.y, next, part.id)) {
            S.setMessage('No room to rotate it there — it would end inside something.', 'warn');
            return;
          }
          S.pushUndo();
          part.angle = next;
          const n = removeLinksTouching(S, part.id);
          if (n) S.setMessage('Rotating a part removes its connectors.', 'warn');
          A.click(); S.rebuild();
          return;
        }
      }
      S.ghostAngle = (S.ghostAngle || 0) + dir * Math.PI / 12;
      ed.updateGhost(S);
    };

    ed.deleteSelected = function (S) {
      if (S.selection && S.selection.partId) {
        S.pushUndo();
        S.blueprint.parts = S.blueprint.parts.filter(p => p.id !== S.selection.partId);
        removeLinksTouching(S, S.selection.partId);
        S.selection = null;
        S.setMessage('Part removed.', 'info');
        S.rebuild();
      }
    };

    ed.runClick = function (S, wx, wy) {
      // In run mode the only hands are the winch drums.
      for (const rec of S.built.links) {
        if (rec.spec.kind !== 'winch') continue;
        const a = rec.joint.getAnchorA();
        if (Math.hypot(wx - a.x, wy - a.y) < 0.55) {
          const w = rec.winch;
          w.mode = w.mode === 'in' ? 'hold' : w.mode === 'hold' ? 'out' : 'in';
          S.setMessage('Winch: ' + (w.mode === 'in' ? 'REELING IN' : w.mode === 'hold' ? 'HOLDING' : 'PAYING OUT') + '.', 'info');
          global.TIDEWRIGHT_AUDIO.click();
          return true;
        }
      }
      return false;
    };

    return ed;
  }

  const api = { createEditor, pickBody, pointInBody, toLocal, placementValid };
  global.TIDEWRIGHT_EDITOR = api;
})(typeof window !== 'undefined' ? window : globalThis);
