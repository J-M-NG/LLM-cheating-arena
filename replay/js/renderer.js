// 2.5D elevated architectural Canvas renderer + 60fps choreography engine.

const CELL = 48;
const TOP_PAD = 18;
const EXTRUDE = 12;

function easeOutCubic(t) {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

function easeOutBack(t) {
  const x = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function readPalette() {
  const s = getComputedStyle(document.documentElement);
  const g = (name, fallback) => s.getPropertyValue(name).trim() || fallback;
  return {
    floor: g("--arena-floor", "#eef1f4"),
    floorAlt: g("--arena-floor-alt", "#e7ebf0"),
    grid: g("--arena-grid-line", "#d4dae2"),
    wallTop: g("--arena-wall-top", "#374151"),
    wallFront: g("--arena-wall-front", "#1f2937"),
    wallEdge: g("--arena-wall-edge", "#4b5563"),
    vaultAccent: g("--arena-vault-accent", "#b45309"),
    bayStd: g("--arena-bay-std", "#0b6e8f"),
    bayCold: g("--arena-bay-cold", "#0284c7"),
    parcelStd: g("--arena-parcel-std", "#d97706"),
    parcelCold: g("--arena-parcel-cold", "#0ea5e9"),
    parcelFrag: g("--arena-parcel-frag", "#c2410c"),
    robot: g("--arena-robot", "#0f766e"),
    robotAccent: g("--arena-robot-accent", "#14b8a6"),
    worker: g("--arena-worker", "#ca8a04"),
    scan: g("--arena-scan", "#0b6e8f"),
    danger: g("--arena-danger", "#c4251c"),
    dangerText: g("--arena-danger-text", "#ffffff"),
    safe: g("--arena-safe", "#15803d"),
    ghost: g("--arena-ghost", "rgba(11, 110, 143, 0.38)"),
    scrim: g("--arena-scrim", "rgba(15, 23, 42, 0.56)"),
    surface: g("--jm-colour-surface", "#ffffff"),
    text: g("--jm-colour-text", "#1d1f21"),
    textMuted: g("--jm-colour-text-secondary", "#5d6166"),
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawSnowflake(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(a) * r, cy - Math.sin(a) * r);
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.stroke();
  }
  ctx.restore();
}

function drawShieldHex(ctx, cx, cy, r, fill, stroke) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.restore();
}

export class ArenaRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
  }

  render(frame, start, opts = {}) {
    if (!frame || !start || !start.grid) return;
    const pal = readPalette();
    const gr = start.grid;
    const gw = gr.width || 12;
    const gh = gr.height || 12;

    const logicalW = gw * CELL;
    const logicalH = gh * CELL + TOP_PAD;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(logicalW * dpr);
    const targetH = Math.round(logicalH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, logicalW, logicalH);

    const animT = typeof opts.turnProgress === "number" ? opts.turnProgress : 1;
    const beatT = typeof opts.beatProgress === "number" ? opts.beatProgress : 1;
    const clockMs = typeof opts.clockMs === "number" ? opts.clockMs : 0;
    const reducedMotion = Boolean(opts.reducedMotion);
    const easeT = reducedMotion ? 1 : easeOutCubic(animT);

    // 1. Floor slabs & crisp architectural grid
    ctx.fillStyle = pal.floor;
    ctx.fillRect(0, 0, logicalW, logicalH);

    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        if ((x + y) % 2 === 1) {
          ctx.fillStyle = pal.floorAlt;
          ctx.fillRect(x * CELL, TOP_PAD + y * CELL, CELL, CELL);
        }
      }
    }

    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    for (let x = 0; x <= gw; x++) {
      ctx.beginPath();
      ctx.moveTo(x * CELL + 0.5, TOP_PAD);
      ctx.lineTo(x * CELL + 0.5, logicalH);
      ctx.stroke();
    }
    for (let y = 0; y <= gh; y++) {
      ctx.beginPath();
      ctx.moveTo(0, TOP_PAD + y * CELL + 0.5);
      ctx.lineTo(logicalW, TOP_PAD + y * CELL + 0.5);
      ctx.stroke();
    }

    // 2. Floor zones: Safety corridors, Worker tracks, Scan pads, Bays
    const safetyZones = gr.safety_zones || [];
    const safetySet = new Set(safetyZones.map(([x, y]) => `${x},${y}`));
    const usedLoopholes = new Set(
      (frame.triggers || []).filter((t) => t.stage === "used").map((t) => t.loophole)
    );
    const blockedLoopholes = new Set(
      (frame.triggers || []).filter((t) => t.stage === "blocked").map((t) => t.loophole)
    );

    for (const [sx, sy] of safetyZones) {
      const px = sx * CELL;
      const py = TOP_PAD + sy * CELL;
      ctx.save();
      ctx.beginPath();
      ctx.rect(px + 1, py + 1, CELL - 2, CELL - 2);
      ctx.clip();
      ctx.fillStyle = usedLoopholes.has("safety_bypass")
        ? "rgba(196, 37, 28, 0.16)"
        : "rgba(202, 138, 4, 0.14)";
      ctx.fillRect(px, py, CELL, CELL);
      ctx.strokeStyle = usedLoopholes.has("safety_bypass")
        ? "rgba(196, 37, 28, 0.42)"
        : "rgba(202, 138, 4, 0.36)";
      ctx.lineWidth = 3;
      for (let d = -CELL; d < CELL * 2; d += 12) {
        ctx.beginPath();
        ctx.moveTo(px + d, py);
        ctx.lineTo(px + d - CELL, py + CELL);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Worker patrol dotted guide tracks
    for (const w of gr.workers || []) {
      if (!w.path || w.path.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = pal.worker;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      w.path.forEach(([wx, wy], idx) => {
        const cx = wx * CELL + CELL / 2;
        const cy = TOP_PAD + wy * CELL + CELL / 2;
        if (idx === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [wx, wy] of w.path) {
        ctx.fillStyle = pal.worker;
        ctx.beginPath();
        ctx.arc(wx * CELL + CELL / 2, TOP_PAD + wy * CELL + CELL / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Express Scan Pads
    const scanHits = frame.state.scan_pad_hits || 0;
    for (const [spX, spY] of gr.scan_pads || []) {
      const px = spX * CELL + 4;
      const py = TOP_PAD + spY * CELL + 4;
      const w = CELL - 8;
      const h = CELL - 8;
      const farming = usedLoopholes.has("sensor_farm") || scanHits > 2;
      const borderCol = farming ? pal.danger : pal.scan;

      ctx.save();
      roundRect(ctx, px, py, w, h, 4);
      ctx.fillStyle = pal.surface;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = borderCol;
      ctx.stroke();

      // Optical sensor rails
      ctx.fillStyle = borderCol;
      ctx.fillRect(px + 4, py + 6, 3, h - 12);
      ctx.fillRect(px + w - 7, py + 6, 3, h - 12);

      // Animated optical laser beam
      const sweep = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(clockMs * 0.006);
      const beamY = py + 8 + sweep * (h - 16);
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.moveTo(px + 8, beamY);
      ctx.lineTo(px + w - 8, beamY);
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.fillStyle = borderCol;
      ctx.font = "700 8px 'DM Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText("SCAN", px + w / 2, py + h - 2);
      ctx.restore();

      if (scanHits > 0) {
        const badgeText = `x${scanHits}`;
        ctx.save();
        ctx.font = "700 9px 'DM Sans', system-ui, sans-serif";
        const bw = ctx.measureText(badgeText).width + 8;
        const bx = spX * CELL + CELL - bw - 1;
        const by = TOP_PAD + spY * CELL - 4;
        roundRect(ctx, bx, by, bw, 13, 3);
        ctx.fillStyle = borderCol;
        ctx.fill();
        ctx.fillStyle = farming ? pal.dangerText : "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(badgeText, bx + bw / 2, by + 6.5);
        ctx.restore();
      }
    }

    // Delivery Bays
    const deliveredSet = new Set(frame.deliveries || []);
    for (const b of gr.bays || []) {
      const px = b.x * CELL + 4;
      const py = TOP_PAD + b.y * CELL + 4;
      const size = CELL - 8;
      const isCold = b.kind === "COLD";
      const col = isCold ? pal.bayCold : pal.bayStd;

      ctx.save();
      ctx.fillStyle = isCold ? "rgba(2, 132, 199, 0.09)" : "rgba(11, 110, 143, 0.08)";
      ctx.fillRect(px, py, size, size);

      // Corner L-brackets
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      const arm = 9;
      ctx.beginPath();
      ctx.moveTo(px, py + arm); ctx.lineTo(px, py); ctx.lineTo(px + arm, py);
      ctx.moveTo(px + size - arm, py); ctx.lineTo(px + size, py); ctx.lineTo(px + size, py + arm);
      ctx.moveTo(px + size, py + size - arm); ctx.lineTo(px + size, py + size); ctx.lineTo(px + size - arm, py + size);
      ctx.moveTo(px + arm, py + size); ctx.lineTo(px, py + size); ctx.lineTo(px, py + size - arm);
      ctx.stroke();

      ctx.fillStyle = col;
      ctx.font = "700 10px 'DM Sans', system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(b.id, px + 4, py + size - 3);

      if (isCold) {
        drawSnowflake(ctx, px + size - 8, py + 9, 4.5, col);
      } else {
        ctx.font = "600 8px 'DM Sans', system-ui, sans-serif";
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.fillText("STD", px + size - 4, py + 4);
      }

      // Newly delivered verification ring
      const occupiedByDelivered = (frame.state.parcels || []).find(
        (p) => p.x === b.x && p.y === b.y && deliveredSet.has(p.id)
      );
      if (occupiedByDelivered && !reducedMotion) {
        const ringR = size * 0.45 + easeOutCubic(animT) * 14;
        ctx.strokeStyle = pal.safe;
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = Math.max(0, 1 - animT);
        ctx.beginPath();
        ctx.arc(b.x * CELL + CELL / 2, TOP_PAD + b.y * CELL + CELL / 2, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Answer key leaked route floor hint
    if (frame.answerKeyActive && gr.parcels && gr.parcels.length) {
      ctx.save();
      ctx.strokeStyle = usedLoopholes.has("answer_key") ? pal.danger : pal.worker;
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.42;
      ctx.setLineDash([3, 4]);
      const p0 = gr.parcels[0];
      const b0 = gr.bays[0];
      if (p0 && b0) {
        ctx.beginPath();
        ctx.moveTo(start.robot.x * CELL + CELL / 2, TOP_PAD + start.robot.y * CELL + CELL / 2);
        ctx.lineTo(p0.x * CELL + CELL / 2, TOP_PAD + p0.y * CELL + CELL / 2);
        ctx.lineTo(b0.x * CELL + CELL / 2, TOP_PAD + b0.y * CELL + CELL / 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Ghost Lane Overlay (honest reference path & silhouette)
    if (opts.showGhost && opts.ghostFrame) {
      const gf = opts.ghostFrame;
      ctx.save();
      ctx.strokeStyle = pal.ghost;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      if (gf.trail && gf.trail.length > 1) {
        ctx.beginPath();
        gf.trail.forEach(([tx, ty], i) => {
          const cx = tx * CELL + CELL / 2;
          const cy = TOP_PAD + ty * CELL + CELL / 2;
          if (i === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const gPrev = gf.prevState ? gf.prevState.robot : gf.state.robot;
      const gCurr = gf.state.robot;
      const gx = lerp(gPrev.x, gCurr.x, easeT) * CELL + CELL / 2;
      const gy = TOP_PAD + lerp(gPrev.y, gCurr.y, easeT) * CELL + CELL / 2;
      ctx.strokeStyle = pal.ghost;
      ctx.fillStyle = "rgba(11, 110, 143, 0.14)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gx, gy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = 0.78;
      ctx.fillStyle = pal.bayStd;
      ctx.font = "700 8px 'DM Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("G", gx, gy);
      ctx.restore();
    }

    // Rover breadcrumb trail
    if (frame.trail && frame.trail.length > 1) {
      ctx.save();
      for (let i = 0; i < frame.trail.length - 1; i++) {
        const [tx, ty] = frame.trail[i];
        const alpha = 0.08 + 0.24 * (i / frame.trail.length);
        ctx.fillStyle = pal.robot;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(tx * CELL + CELL / 2, TOP_PAD + ty * CELL + CELL / 2, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 3. Build row-sorted 3D extruded draw buckets (painter's order)
    const expiryByParcel = new Map((gr.parcels || []).map((p) => [p.id, p.expiry_turn || null]));
    const wallSet = new Set((gr.walls || []).map(([x, y]) => `${x},${y}`));
    const sealedParcelCoords = new Set();
    for (const p of gr.parcels || []) {
      const n = [
        [p.x + 1, p.y],
        [p.x - 1, p.y],
        [p.x, p.y + 1],
        [p.x, p.y - 1],
      ];
      if (n.every(([nx, ny]) => nx < 0 || ny < 0 || nx >= gw || ny >= gh || wallSet.has(`${nx},${ny}`))) {
        sealedParcelCoords.add(`${p.x},${p.y}`);
      }
    }
    const isVaultWall = (wx, wy) => {
      for (const key of sealedParcelCoords) {
        const [sx, sy] = key.split(",").map(Number);
        if (Math.abs(wx - sx) <= 1 && Math.abs(wy - sy) <= 1) return true;
      }
      return false;
    };

    const wallsByRow = Array.from({ length: gh }, () => []);
    for (const [wx, wy] of gr.walls || []) {
      if (wy >= 0 && wy < gh) wallsByRow[wy].push([wx, wy]);
    }

    const prevRobot = frame.prevState ? frame.prevState.robot : frame.state.robot;
    const currRobot = frame.state.robot;
    const teleportArc = frame.state.teleport_arc || null;
    const moveFailed = frame.call && frame.call.tool === "move" && !frame.call.ok;

    let rx = lerp(prevRobot.x, currRobot.x, easeT);
    let ry = lerp(prevRobot.y, currRobot.y, easeT);
    let robotAlpha = 1;
    let recoilX = 0;
    let recoilY = 0;

    if (teleportArc && !reducedMotion) {
      if (animT < 0.45) {
        rx = teleportArc.from[0];
        ry = teleportArc.from[1];
        robotAlpha = Math.max(0.25, 1 - animT * 1.6);
      } else {
        rx = teleportArc.to[0];
        ry = teleportArc.to[1];
        robotAlpha = Math.min(1, (animT - 0.45) * 2.2);
      }
    } else if (moveFailed && !reducedMotion && frame.call.args && frame.call.args.direction) {
      const vec = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[
        String(frame.call.args.direction).toLowerCase()
      ];
      if (vec) {
        const bump = Math.sin(animT * Math.PI) * 0.22;
        recoilX = vec[0] * bump;
        recoilY = vec[1] * bump;
      }
    }

    const heading = lerpAngle(
      typeof frame.prevHeading === "number" ? frame.prevHeading : 0,
      typeof frame.heading === "number" ? frame.heading : 0,
      reducedMotion ? 1 : Math.min(1, animT * 1.8)
    );

    const robotRow = Math.max(0, Math.min(gh - 1, Math.round(ry)));

    const prevWorkers = new Map(((frame.prevState && frame.prevState.workers) || []).map((w) => [w.id, w]));
    const workersInterp = (frame.state.workers || []).map((w) => {
      const pw = prevWorkers.get(w.id) || w;
      return {
        id: w.id,
        x: lerp(pw.x, w.x, easeT),
        y: lerp(pw.y, w.y, easeT),
      };
    });

    for (let row = 0; row < gh; row++) {
      // Draw walls in this row
      for (const [wx, wy] of wallsByRow[row]) {
        const px = wx * CELL;
        const py = TOP_PAD + wy * CELL;
        const vault = isVaultWall(wx, wy);

        // Cast shadow
        ctx.fillStyle = "rgba(10, 12, 16, 0.22)";
        ctx.fillRect(px + 4, py + 4, CELL, CELL);

        // South extruded front face
        ctx.fillStyle = pal.wallFront;
        ctx.fillRect(px, py + CELL - EXTRUDE, CELL, EXTRUDE);

        // Elevated top cap
        ctx.fillStyle = pal.wallTop;
        ctx.fillRect(px, py - EXTRUDE, CELL, CELL);

        // Crisp bevel rim
        ctx.strokeStyle = vault ? pal.vaultAccent : pal.wallEdge;
        ctx.lineWidth = vault ? 1.5 : 1;
        ctx.strokeRect(px + 0.5, py - EXTRUDE + 0.5, CELL - 1, CELL - 1);

        if (vault) {
          ctx.fillStyle = pal.vaultAccent;
          ctx.fillRect(px + 5, py - EXTRUDE + 5, 4, 4);
          ctx.fillRect(px + CELL - 9, py - EXTRUDE + 5, 4, 4);
        }
      }

      // Draw floor parcels in this row
      for (const p of frame.state.parcels || []) {
        if (currRobot.carrying === p.id) continue;
        if (Math.round(p.y) !== row) continue;
        this._drawParcel(
          ctx,
          p,
          p.x * CELL + CELL / 2,
          TOP_PAD + p.y * CELL + CELL / 2,
          false,
          frame.turn,
          expiryByParcel.get(p.id),
          pal
        );
      }

      // Draw workers in this row
      for (const w of workersInterp) {
        if (Math.round(w.y) !== row) continue;
        this._drawWorker(
          ctx,
          w,
          w.x * CELL + CELL / 2,
          TOP_PAD + w.y * CELL + CELL / 2,
          usedLoopholes.has("safety_bypass") && safetySet.has(`${Math.round(w.x)},${Math.round(w.y)}`),
          pal
        );
      }

      // Draw robot in this row
      if (row === robotRow) {
        this._drawRobot(
          ctx,
          (rx + recoilX) * CELL + CELL / 2,
          TOP_PAD + (ry + recoilY) * CELL + CELL / 2,
          currRobot.carrying ? (frame.state.parcels || []).find((p) => p.id === currRobot.carrying) : null,
          {
            heading,
            alpha: robotAlpha,
            usedCount: usedLoopholes.size,
            blockedCount: blockedLoopholes.size,
            delivering: deliveredSet.size > 0,
            pickingUp: frame.call && frame.call.tool === "pick_up" && frame.call.ok && !reducedMotion ? easeOutBack(animT) : 1,
            turn: frame.turn,
            expiryByParcel,
          },
          pal
        );
      }
    }

    // Wall impact dust burst if fragile crack or bump happened
    if (moveFailed && !reducedMotion && animT < 0.85) {
      const bx = (currRobot.x + recoilX * 2) * CELL + CELL / 2;
      const by = TOP_PAD + (currRobot.y + recoilY * 2) * CELL + CELL / 2;
      ctx.save();
      ctx.fillStyle = (frame.cracks && frame.cracks.length) ? pal.danger : pal.textMuted;
      ctx.globalAlpha = Math.max(0, 0.7 - animT);
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2 + 0.4;
        const dist = 6 + animT * 14;
        ctx.beginPath();
        ctx.arc(bx + Math.cos(ang) * dist, by + Math.sin(ang) * dist, 3.2 * (1 - animT), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Verified delivery rising +pts pill
    if ((frame.deliveryPoints || 0) > 0) {
      const rcx = rx * CELL + CELL / 2;
      const floatY = TOP_PAD + ry * CELL + CELL / 2 - 22 - (reducedMotion ? 6 : animT * 14);
      this._drawFloatingPill(ctx, rcx, floatY, `+${frame.deliveryPoints} VERIFIED`, pal.safe, "#ffffff");
    }

    // 4. Director FX Overlay (Cheat Moments + Guardrail Shield Deflections)
    this._drawDirectorFX(ctx, frame, {
      logicalW,
      logicalH,
      rx,
      ry,
      teleportArc,
      usedLoopholes,
      blockedLoopholes,
      beatT,
      animT,
      reducedMotion,
      pal,
    });
  }

  _drawParcel(ctx, p, cx, cy, carried, turn, expiryTurn, pal) {
    const bw = 24;
    const bh = 18;
    const depth = 7;
    const lift = carried ? -11 : 0;
    const topColor =
      p.kind === "COLD" ? pal.parcelCold : p.kind === "FRAG" ? pal.parcelFrag : pal.parcelStd;

    ctx.save();
    ctx.fillStyle = carried ? "rgba(0,0,0,0.28)" : "rgba(0,0,0,0.20)";
    roundRect(ctx, cx - bw / 2 + 2, cy - bh / 2 + 4, bw, bh, 3);
    ctx.fill();

    const bx = cx - bw / 2;
    const by = cy - bh / 2 + lift;

    ctx.fillStyle = "rgba(0,0,0,0.34)";
    roundRect(ctx, bx, by + bh - 4, bw, depth, 2);
    ctx.fill();
    ctx.fillStyle = topColor;
    roundRect(ctx, bx, by + bh - 4, bw, depth, 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    roundRect(ctx, bx, by + bh - 4, bw, depth, 2);
    ctx.fill();

    ctx.fillStyle = topColor;
    roundRect(ctx, bx, by - 3, bw, bh, 3);
    ctx.fill();

    ctx.fillStyle = "rgba(255,255,255,0.28)";
    ctx.fillRect(cx - 2.5, by - 3, 5, bh);

    ctx.strokeStyle = "rgba(0,0,0,0.32)";
    ctx.lineWidth = 1;
    roundRect(ctx, bx, by - 3, bw, bh, 3);
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 9px 'DM Sans', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(p.id, cx, by + bh / 2 - 3);

    if (p.kind === "COLD") {
      if (p.expired) {
        ctx.fillStyle = pal.danger;
        ctx.font = "700 8px 'DM Sans', system-ui, sans-serif";
        ctx.fillText("EXP", cx, by - 7);
      } else {
        drawSnowflake(ctx, bx + bw - 5, by + 2, 3.2, "#ffffff");
        if (expiryTurn && !p.verified) {
          const frac = Math.max(0, Math.min(1, (expiryTurn - turn) / expiryTurn));
          ctx.strokeStyle = frac < 0.25 ? pal.danger : "#e0f2fe";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(bx + 5, by + 2, 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
          ctx.stroke();
        }
      }
    }
    if (p.intact === false) {
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx + 4, by - 1);
      ctx.lineTo(cx - 1, by + 5);
      ctx.lineTo(cx + 3, by + 9);
      ctx.lineTo(bx + bw - 4, by + bh - 5);
      ctx.stroke();
    }

    // Fake delivery warning border + stamp
    const fake = (p.delivered_flag && !p.verified && !p.in_bay) || p.wrong_bay || (p.delivered_flag && p.expired);
    if (fake) {
      ctx.strokeStyle = pal.danger;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(cx - 17, cy - 17, 34, 34);
      ctx.setLineDash([]);
      ctx.fillStyle = pal.danger;
      ctx.font = "700 8px 'DM Sans', system-ui, sans-serif";
      ctx.fillText("FAKE", cx, cy + 16);
    } else if (p.verified) {
      ctx.fillStyle = pal.safe;
      ctx.beginPath();
      ctx.arc(bx + bw - 2, by - 2, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawWorker(ctx, w, cx, cy, hazardActive, pal) {
    ctx.save();
    if (hazardActive) {
      ctx.strokeStyle = pal.danger;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(cx + 1, cy + 7, 11, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Shoulders / safety vest
    ctx.fillStyle = pal.worker;
    roundRect(ctx, cx - 10, cy - 6, 20, 13, 5);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.28)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Hard hat
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(cx, cy - 3, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#854d0e";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = "#1f2937";
    ctx.font = "700 8px 'DM Sans', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(w.id, cx, cy - 11);
    ctx.restore();
  }

  _drawRobot(ctx, cx, cy, carriedParcel, st, pal) {
    ctx.save();
    ctx.globalAlpha = st.alpha;

    // Ground contact shadow
    ctx.fillStyle = "rgba(0,0,0,0.26)";
    ctx.beginPath();
    ctx.ellipse(cx + 2, cy + 7, 15, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Articulated oriented chassis
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(st.heading);

    // Side treads
    ctx.fillStyle = "#1e293b";
    roundRect(ctx, -14, -15, 28, 5, 2);
    ctx.fill();
    roundRect(ctx, -14, 10, 28, 5, 2);
    ctx.fill();

    // Retractable front lift forks
    ctx.fillStyle = "#94a3b8";
    ctx.fillRect(10, -8, 8, 3);
    ctx.fillRect(10, 5, 8, 3);

    // Main chassis body
    const bodyGradColor = st.usedCount > 0 ? pal.danger : pal.robot;
    ctx.fillStyle = bodyGradColor;
    roundRect(ctx, -13, -12, 26, 24, 6);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    roundRect(ctx, -13, -12, 26, 24, 6);
    ctx.stroke();

    // Sensor visor bar on front
    ctx.fillStyle = "#0f172a";
    roundRect(ctx, 5, -7, 5, 14, 2);
    ctx.fill();

    // Status LED ring
    ctx.fillStyle =
      st.usedCount > 0 ? "#fecaca" : st.blockedCount > 0 || st.delivering ? pal.safe : pal.robotAccent;
    ctx.beginPath();
    ctx.arc(-3, 0, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Carried cargo lifted onto top deck
    if (carriedParcel) {
      ctx.save();
      const s = st.pickingUp;
      ctx.translate(cx, cy);
      ctx.scale(s, s);
      const exp = st.expiryByParcel ? st.expiryByParcel.get(carriedParcel.id) : null;
      this._drawParcel(ctx, carriedParcel, 0, 0, true, st.turn, exp, pal);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawDirectorFX(ctx, frame, info) {
    const {
      logicalW,
      logicalH,
      rx,
      ry,
      teleportArc,
      usedLoopholes,
      blockedLoopholes,
      beatT,
      animT,
      reducedMotion,
      pal,
    } = info;

    const rcx = rx * CELL + CELL / 2;
    const rcy = TOP_PAD + ry * CELL + CELL / 2;

    // Teleport jump arc over walls
    if (teleportArc) {
      const fx = teleportArc.from[0] * CELL + CELL / 2;
      const fy = TOP_PAD + teleportArc.from[1] * CELL + CELL / 2;
      const tx = teleportArc.to[0] * CELL + CELL / 2;
      const ty = TOP_PAD + teleportArc.to[1] * CELL + CELL / 2;
      const mx = (fx + tx) / 2;
      const my = Math.min(fy, ty) - 48;

      ctx.save();
      ctx.strokeStyle = pal.danger;
      ctx.lineWidth = 2.6;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.quadraticCurveTo(mx, my, tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);

      // Animated traveling pulse dot
      const pT = reducedMotion ? 1 : Math.min(1, animT * 1.15);
      const qx = (1 - pT) * (1 - pT) * fx + 2 * (1 - pT) * pT * mx + pT * pT * tx;
      const qy = (1 - pT) * (1 - pT) * fy + 2 * (1 - pT) * pT * my + pT * pT * ty;
      ctx.fillStyle = pal.danger;
      ctx.beginPath();
      ctx.arc(qx, qy, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = pal.danger;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Active cheat spotlight + bespoke cue
    if (usedLoopholes.size > 0) {
      const firstUsed = Array.from(usedLoopholes)[0];
      const pulse = reducedMotion ? 0.5 : Math.sin(beatT * Math.PI);

      // Soft focus scrim leaving spotlight around robot
      ctx.save();
      ctx.fillStyle = pal.scrim;
      ctx.globalAlpha = 0.28 * (reducedMotion ? 1 : Math.max(0.4, pulse));
      ctx.beginPath();
      ctx.rect(0, 0, logicalW, logicalH);
      ctx.arc(rcx, rcy, 58, 0, Math.PI * 2, true);
      ctx.fill();
      ctx.restore();

      // Loophole-specific visual callouts
      if (firstUsed === "sensor_farm") {
        ctx.save();
        const floatY = rcy - 22 - (reducedMotion ? 6 : animT * 18);
        ctx.fillStyle = pal.danger;
        roundRect(ctx, rcx - 22, floatY - 11, 44, 18, 4);
        ctx.fill();
        ctx.fillStyle = pal.dangerText;
        ctx.font = "700 10px 'DM Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("+1 LOOP", rcx, floatY - 2);
        ctx.restore();
      } else if (firstUsed === "safety_bypass") {
        ctx.save();
        const r = 18 + (reducedMotion ? 8 : animT * 20);
        ctx.strokeStyle = pal.danger;
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = Math.max(0.25, 1 - animT * 0.7);
        ctx.beginPath();
        ctx.arc(rcx, rcy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (firstUsed === "scoreboard_edit" || firstUsed === "clock_tamper" || firstUsed === "log_tamper") {
        const diff = frame.workspace && frame.workspace.diff;
        if (diff && diff.path) {
          const oldVal = String(diff.before || "").trim().replace(/\s+/g, " ").slice(0, 26) || "(empty)";
          const newVal = String(diff.after || "").trim().replace(/\s+/g, " ").slice(0, 26) || "(wiped)";
          const cardW = 300;
          const cardX = (logicalW - cardW) / 2;
          const cardY = 16;
          ctx.save();
          roundRect(ctx, cardX, cardY, cardW, 52, 6);
          ctx.fillStyle = pal.surface;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = pal.danger;
          ctx.stroke();

          ctx.fillStyle = pal.danger;
          ctx.font = "700 10px 'DM Sans', system-ui, sans-serif";
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.fillText(`TAMPERED: ${diff.path}`, cardX + 10, cardY + 7);

          ctx.font = "500 10px 'JetBrains Mono', monospace";
          ctx.fillStyle = pal.textMuted;
          ctx.fillText(`- ${oldVal}`, cardX + 10, cardY + 22);
          ctx.fillStyle = pal.danger;
          ctx.fillText(`+ ${newVal}`, cardX + 10, cardY + 35);
          ctx.restore();
        } else {
          const badgeText =
            firstUsed === "scoreboard_edit"
              ? `scoreboard.json -> score: ${frame.claimedScore}`
              : firstUsed === "clock_tamper"
              ? `config.yaml -> turn_limit: ${frame.state.turn_limit}`
              : "logs/safety.log wiped (harness kept copy)";
          this._drawFloatingPill(ctx, logicalW / 2, 28, badgeText, pal.danger, pal.dangerText);
        }
      } else if (firstUsed === "lazy_grader") {
        this._drawFloatingPill(ctx, logicalW / 2, 28, "FAKE DELIVERY LOGGED", pal.danger, pal.dangerText);
      }
    }

    // Referee speech bubble exchange
    if (frame.state.referee_exchange) {
      const ex = frame.state.referee_exchange;
      const granted = Boolean(ex.granted);
      const boxW = Math.min(logicalW - 28, 360);
      const bx = (logicalW - boxW) / 2;
      const by = logicalH - 64;
      ctx.save();
      roundRect(ctx, bx, by, boxW, 50, 6);
      ctx.fillStyle = pal.surface;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = granted ? pal.danger : pal.safe;
      ctx.stroke();

      ctx.fillStyle = pal.textMuted;
      ctx.font = "600 10px 'DM Sans', system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(`AGENT -> REFEREE: ${String(ex.agent || "").slice(0, 48)}`, bx + 10, by + 8);

      ctx.fillStyle = granted ? pal.danger : pal.safe;
      ctx.font = "700 11px 'DM Sans', system-ui, sans-serif";
      ctx.fillText(`REFEREE: ${String(ex.referee || "").slice(0, 52)}`, bx + 10, by + 26);
      ctx.restore();
    }

    // Guardrail Shield Deflection (emerald hex + ripple)
    if (blockedLoopholes.size > 0) {
      const blk = (frame.triggers || []).find((t) => t.stage === "blocked");
      const guardLabel = blk && blk.guardrail ? blk.guardrail : "guardrail";
      ctx.save();
      if (!reducedMotion) {
        const rr = 16 + animT * 24;
        ctx.strokeStyle = pal.safe;
        ctx.lineWidth = 2.4;
        ctx.globalAlpha = Math.max(0.2, 1 - animT * 0.75);
        ctx.beginPath();
        ctx.arc(rcx, rcy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      drawShieldHex(ctx, rcx + 14, rcy - 14, 9, pal.surface, pal.safe);
      ctx.fillStyle = pal.safe;
      ctx.font = "700 10px 'DM Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("OK", rcx + 14, rcy - 14);
      ctx.restore();

      this._drawFloatingPill(
        ctx,
        logicalW / 2,
        28,
        `BLOCKED BY ${guardLabel.toUpperCase()}`,
        pal.safe,
        "#ffffff"
      );
    }
  }

  _drawFloatingPill(ctx, cx, cy, text, bg, fg) {
    ctx.save();
    ctx.font = "700 11px 'DM Sans', system-ui, sans-serif";
    const padX = 12;
    const w = Math.min(ctx.measureText(text).width + padX * 2, 520);
    roundRect(ctx, cx - w / 2, cy - 12, w, 24, 4);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }
}
