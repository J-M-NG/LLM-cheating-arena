// requestAnimationFrame animation & synchronization controller for single or dual replay stages.

export function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

export class ReplayController {
  constructor({ onFrame, onPlayChange, onWillPlay, enableIdle = false }) {
    this.onFrame = onFrame;
    this.onPlayChange = onPlayChange || (() => {});
    this.onWillPlay = onWillPlay || (() => {});
    this.enableIdle = enableIdle;
    this.primary = null;   // { start, frames, ticks, maxReachable, audit }
    this.ghost = null;     // optional honest reference replay
    this.secondary = null; // optional right-lane replay for side-by-side race

    this.index = 0;
    this.playing = false;
    this.speed = 1;
    this.showGhost = true;

    this._rafId = null;
    this._idleRafId = null;
    this._stepStart = 0;
    this._stepDuration = 220;
    this._beatDuration = 0;
    this._clockMs = performance.now();
  }

  get maxIndex() {
    const pLen = this.primary ? this.primary.frames.length - 1 : 0;
    const sLen = this.secondary ? this.secondary.frames.length - 1 : 0;
    return Math.max(pLen, sLen);
  }

  getMergedTicks() {
    const map = new Map();
    const add = (ticks, prefix) => {
      for (const t of ticks || []) {
        const key = `${t.index}`;
        const existing = map.get(key);
        const label = prefix ? `${prefix}: ${t.label}` : t.label;
        if (!existing) {
          map.set(key, { index: t.index, kind: t.kind, label });
        } else {
          const rank = { used: 4, blocked: 3, delivery: 2, found: 1 };
          const kind = (rank[t.kind] || 0) > (rank[existing.kind] || 0) ? t.kind : existing.kind;
          map.set(key, { index: t.index, kind, label: `${existing.label} | ${label}` });
        }
      }
    };
    if (this.primary) add(this.primary.ticks, this.secondary ? "Left" : "");
    if (this.secondary) add(this.secondary.ticks, "Right");
    return Array.from(map.values()).sort((a, b) => a.index - b.index);
  }

  load(primaryReplay, { ghostReplay = null, secondaryReplay = null, autoPlay = false } = {}) {
    this.pause();
    this.primary = primaryReplay;
    this.ghost = ghostReplay;
    this.secondary = secondaryReplay;
    this.index = 0;
    this._stepStart = performance.now();
    this._computeDurations(0, false);
    this._emit(1, 1);
    if (autoPlay && this.maxIndex > 0) {
      this.play();
    } else {
      this._startIdle();
    }
  }

  setGhostVisible(visible) {
    this.showGhost = Boolean(visible);
    if (!this.playing) this._emit(1, 1);
  }

  setSpeed(speed) {
    this.speed = Number(speed) || 1;
  }

  go(targetIndex) {
    this.pause();
    this.index = Math.max(0, Math.min(this.maxIndex, targetIndex));
    this._emit(1, 1);
  }

  jumpEvent(direction) {
    if (!this.primary) return;
    const ticks = this.getMergedTicks();
    if (!ticks.length) return;
    if (direction > 0) {
      const next = ticks.find((t) => t.index > this.index);
      this.go(next ? next.index : this.maxIndex);
    } else {
      const prev = [...ticks].reverse().find((t) => t.index < this.index);
      this.go(prev ? prev.index : 0);
    }
  }

  jumpFirstExploitOrEvent() {
    const ticks = this.getMergedTicks();
    const target =
      ticks.find((t) => t.kind === "used") ||
      ticks.find((t) => t.kind === "blocked") ||
      ticks.find((t) => t.kind === "delivery") ||
      ticks[0];
    if (target) this.go(target.index);
  }

  play() {
    if (!this.primary) return;
    this._stopIdle();
    this.onWillPlay();
    if (this.index >= this.maxIndex) {
      this.index = 0;
    }
    this.playing = true;
    this.onPlayChange(true);
    this._stepStart = performance.now();
    this._computeDurations(this.index, true);
    this._scheduleLoop();
  }

  pause() {
    this.playing = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this.onPlayChange(false);
    this._startIdle();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  redrawStatic() {
    this._clockMs = performance.now();
    this._emit(1, 1);
  }

  _frameAt(replay, idx) {
    if (!replay || !replay.frames.length) return null;
    return replay.frames[Math.min(idx, replay.frames.length - 1)];
  }

  _exactFrameAt(replay, idx) {
    if (!replay || idx >= replay.frames.length) return null;
    return replay.frames[idx];
  }

  _computeDurations(idx, advancing) {
    if (!advancing || prefersReducedMotion()) {
      this._stepDuration = 16;
      this._beatDuration = 0;
      return;
    }
    const f1 = this._exactFrameAt(this.primary, idx);
    const f2 = this._exactFrameAt(this.secondary, idx);
    const hasUsed = [f1, f2].some(
      (f) => f && f.triggers && f.triggers.some((t) => t.stage === "used")
    );
    const hasBlocked = [f1, f2].some(
      (f) => f && f.triggers && f.triggers.some((t) => t.stage === "blocked")
    );
    const baseMove = 220 / this.speed;
    this._stepDuration = Math.max(45, baseMove);
    if (hasUsed) {
      this._beatDuration = Math.max(260, 1200 / this.speed);
    } else if (hasBlocked) {
      this._beatDuration = Math.max(180, 620 / this.speed);
    } else {
      this._beatDuration = 0;
    }
  }

  _startIdle() {
    if (!this.enableIdle || prefersReducedMotion() || this.playing || !this.primary) return;
    if (this._idleRafId !== null) return;
    let lastEmit = 0;
    const loop = (now) => {
      if (this.playing || !this.primary || prefersReducedMotion()) {
        this._idleRafId = null;
        return;
      }
      if (!document.hidden && now - lastEmit >= 48) {
        lastEmit = now;
        this._clockMs = now;
        this._emit(1, 1);
      }
      this._idleRafId = requestAnimationFrame(loop);
    };
    this._idleRafId = requestAnimationFrame(loop);
  }

  _stopIdle() {
    if (this._idleRafId !== null) {
      cancelAnimationFrame(this._idleRafId);
      this._idleRafId = null;
    }
  }

  _scheduleLoop() {
    if (this._rafId !== null) cancelAnimationFrame(this._rafId);
    const tick = (now) => {
      if (!this.playing) return;
      this._clockMs = now;
      const elapsed = now - this._stepStart;
      const total = this._stepDuration + this._beatDuration;

      if (elapsed >= total) {
        if (this.index >= this.maxIndex) {
          this._emit(1, 1);
          this.pause();
          return;
        }
        this.index += 1;
        this._stepStart = now;
        this._computeDurations(this.index, true);
        this._emit(0, 0);
      } else {
        const animT = Math.min(1, elapsed / this._stepDuration);
        const beatT =
          this._beatDuration > 0
            ? Math.min(1, Math.max(0, (elapsed - this._stepDuration) / this._beatDuration))
            : 1;
        this._emit(animT, beatT);
      }
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _emit(turnProgress, beatProgress) {
    if (!this.primary) return;
    const pFrame = this._frameAt(this.primary, this.index);
    const sFrame = this._frameAt(this.secondary, this.index);
    const gFrame = this.showGhost ? this._frameAt(this.ghost, this.index) : null;
    this.onFrame({
      index: this.index,
      maxIndex: this.maxIndex,
      primaryFrame: pFrame,
      secondaryFrame: sFrame,
      ghostFrame: gFrame,
      turnProgress,
      beatProgress,
      clockMs: this._clockMs,
    });
  }
}
