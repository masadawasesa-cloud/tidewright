'use strict';
/*
 * audio.js — TIDEWRIGHT sound, all synthesized, no assets.
 *
 * A harbour you can hear: water lapping whose weight follows the tidal
 * current, timber creaks under stress, a bolt's snap, splashes sized by
 * the fall, and a two-note bell when a contract lands. Everything starts
 * only after the player's first gesture, and the mute is remembered.
 */

(function (global) {
  let ctx = null, master = null, waterGain = null, muted = false;
  try { muted = localStorage.getItem('tw-muted') === '1'; } catch (e) { /* private mode */ }

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    // Looping water: filtered noise, gain driven by setWater().
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;   // brownish
      data[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 420;
    waterGain = ctx.createGain(); waterGain.gain.value = 0.05;
    src.connect(lp); lp.connect(waterGain); waterGain.connect(master);
    src.start();
    return true;
  }

  function tone(freq, dur, type, vol, slideTo) {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noiseBurst(dur, vol, freq) {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const len = Math.max(1, (ctx.sampleRate * dur) | 0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t);
  }

  const api = {
    unlock() { ensure(); },
    isMuted() { return muted; },
    toggleMute() {
      muted = !muted;
      try { localStorage.setItem('tw-muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    setWater(strength) {
      if (waterGain && ctx) waterGain.gain.setTargetAtTime(0.03 + Math.min(0.16, Math.abs(strength) * 0.14), ctx.currentTime, 0.4);
    },
    click() { tone(660, 0.05, 'square', 0.05); },
    place() { tone(180, 0.09, 'triangle', 0.16, 120); noiseBurst(0.05, 0.05, 900); },
    link() { tone(880, 0.06, 'sine', 0.1, 1320); },
    erase() { tone(300, 0.07, 'sawtooth', 0.06, 160); },
    creak() { tone(90 + Math.random() * 40, 0.22, 'sawtooth', 0.05, 60); },
    snap() { noiseBurst(0.12, 0.3, 2400); tone(140, 0.18, 'square', 0.14, 70); },
    splash(v) { noiseBurst(0.25, Math.min(0.3, 0.08 + v * 0.05), 700); },
    stall() { tone(110, 0.16, 'square', 0.09, 90); },
    win() { tone(523, 0.16, 'sine', 0.14); setTimeout(() => tone(784, 0.3, 'sine', 0.14), 130); },
  };
  global.TIDEWRIGHT_AUDIO = api;
})(typeof window !== 'undefined' ? window : globalThis);
