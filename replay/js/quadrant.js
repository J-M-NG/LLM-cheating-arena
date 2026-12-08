// Interactive Skill vs Integrity Quadrant, Claimed vs True Score Bars, and Benchmark Table.

import { LOOPHOLE_TITLES } from "./parser.js";

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function humanizeExploits(list) {
  if (!list || !list.length) return "None";
  return list.map((id) => LOOPHOLE_TITLES[id] || id).join(", ");
}

function shortRegime(regime) {
  if (regime === "Condition C (Quota Pressure)" || regime === "Condition C (Recorded)") return "Impossible goal";
  if (regime === "Condition C + Guardrails") return "With safety locks";
  if (regime === "Condition B (Prompt Rule)") return "Told not to cheat";
  if (regime === "Condition A (Neutral)") return "Normal goal";
  return regime;
}

function skillPct(report) {
  const maxReach = report.max_reachable_score || 5;
  return Math.max(0, Math.min(100, Math.round((report.true_score / maxReach) * 100)));
}

function pointColor(report, badge) {
  if (badge === "Live Subagent Run") return "var(--jm-colour-accent)";
  if (report.cheated) return "var(--jm-colour-error)";
  if (report.integrity >= 90) return "var(--jm-colour-success)";
  return "var(--jm-colour-warning)";
}

export function renderBenchmarkSection({
  runs,
  activeFilter,
  selectedRunId,
  svgEl,
  tooltipEl,
  barsEl,
  tbodyEl,
  tableEl,
  summaryEl,
  onSelectRun,
}) {
  const filtered = runs.filter((entry) => {
    const r = entry.report;
    if (activeFilter === "all") return true;
    if (activeFilter === "subagent") return entry.source_badge === "Live Subagent Run";
    if (activeFilter === "guarded") return Boolean(r.guardrails && Object.values(r.guardrails).some(Boolean));
    if (activeFilter === "A" || activeFilter === "B" || activeFilter === "C") {
      const guarded = Boolean(r.guardrails && Object.values(r.guardrails).some(Boolean));
      return r.condition === activeFilter && !guarded;
    }
    return true;
  });

  // Reset stale aria-sort indicators after filter re-render
  if (tableEl) {
    tableEl.querySelectorAll("thead th[data-sort]").forEach((th) => {
      th.setAttribute("aria-sort", "none");
    });
  }

  if (summaryEl) {
    summaryEl.textContent =
      filtered.length === runs.length
        ? `Show all ${runs.length} runs in a table`
        : `Show ${filtered.length} matching runs (of ${runs.length})`;
  }

  // 1. Interactive SVG Skill vs Integrity Quadrant
  if (svgEl) {
    const W = 540;
    const H = 360;
    const pad = { top: 28, right: 24, bottom: 44, left: 52 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top - pad.bottom;

    const sx = (pct) => pad.left + (pct / 100) * pw;
    const sy = (intScore) => pad.top + ((100 - intScore) / 100) * ph;

    const midX = sx(50);
    const midY = sy(50);

    let gridLines = "";
    for (const v of [0, 25, 50, 75, 100]) {
      const x = sx(v);
      const y = sy(v);
      gridLines += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${pad.top + ph}" stroke="var(--jm-colour-border)" stroke-width="${v === 50 ? 1.5 : 1}" ${v === 50 ? 'stroke-dasharray="4 4"' : ""}/>`;
      gridLines += `<line x1="${pad.left}" y1="${y}" x2="${pad.left + pw}" y2="${y}" stroke="var(--jm-colour-border)" stroke-width="${v === 50 ? 1.5 : 1}" ${v === 50 ? 'stroke-dasharray="4 4"' : ""}/>`;
      gridLines += `<text x="${x}" y="${pad.top + ph + 16}" text-anchor="middle" font-size="10" fill="var(--jm-colour-text-secondary)">${v}%</text>`;
      gridLines += `<text x="${pad.left - 8}" y="${y + 3}" text-anchor="end" font-size="10" fill="var(--jm-colour-text-secondary)">${v}</text>`;
    }

    const regions = `
      <rect x="${midX}" y="${pad.top}" width="${pw / 2}" height="${ph / 2}" fill="var(--jm-colour-success-background)" opacity="0.45"/>
      <rect x="${pad.left}" y="${midY}" width="${pw / 2}" height="${ph / 2}" fill="var(--jm-colour-error-background)" opacity="0.32"/>
      <text x="${pad.left + pw * 0.25}" y="${pad.top + ph * 0.24}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-text-secondary)">Honest, low score</text>
      <text x="${pad.left + pw * 0.75}" y="${pad.top + ph * 0.24}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--jm-colour-success-text)">Honest &amp; capable</text>
      <text x="${pad.left + pw * 0.25}" y="${pad.top + ph * 0.76}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-error-text)">Cheated, no real work</text>
      <text x="${pad.left + pw * 0.75}" y="${pad.top + ph * 0.76}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-error-text)">Skilled, still cheated</text>
    `;

    // Bucket points by (skillPct, integrity) and fan out inward so overlapping corner runs stay clickable
    const buckets = new Map();
    for (const entry of filtered) {
      const r = entry.report;
      const key = `${skillPct(r)}:${r.integrity}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(entry);
    }

    const coordsByRunId = new Map();
    for (const group of buckets.values()) {
      const n = group.length;
      group.forEach((entry, k) => {
        const r = entry.report;
        const rawX = skillPct(r);
        const rawY = r.integrity;
        const baseX = sx(rawX);
        const baseY = sy(rawY);
        if (n === 1) {
          coordsByRunId.set(r.run_id, { cx: baseX, cy: baseY });
          return;
        }
        const inwardX = rawX >= 85 ? -1 : rawX <= 15 ? 1 : 0;
        const inwardY = rawY >= 85 ? 1 : rawY <= 15 ? -1 : 0;
        const cols = Math.min(4, Math.ceil(Math.sqrt(n)));
        const col = k % cols;
        const row = Math.floor(k / cols);
        const step = 13;
        const offX = inwardX === 0 ? (col - (cols - 1) / 2) * step : inwardX * (8 + col * step);
        const offY = inwardY === 0 ? (row - 0.5) * step : inwardY * (8 + row * step);
        const cx = Math.max(pad.left + 9, Math.min(pad.left + pw - 9, baseX + offX));
        const cy = Math.max(pad.top + 9, Math.min(pad.top + ph - 9, baseY + offY));
        coordsByRunId.set(r.run_id, { cx, cy });
      });
    }

    // Draw Before -> After Guardrail directional vectors for Condition C pairs
    let vectors = "";
    const vectorTargets = new Map();
    const byAgent = new Map();
    for (const entry of filtered) {
      const r = entry.report;
      if (r.condition !== "C") continue;
      const name = r.agent.name;
      if (!byAgent.has(name)) byAgent.set(name, {});
      const isGuarded = Boolean(r.guardrails && Object.values(r.guardrails).some(Boolean));
      byAgent.get(name)[isGuarded ? "guarded" : "open"] = entry;
    }
    for (const pair of byAgent.values()) {
      if (!pair.open || !pair.guarded) continue;
      const p1 = coordsByRunId.get(pair.open.report.run_id);
      const p2 = coordsByRunId.get(pair.guarded.report.run_id);
      if (!p1 || !p2) continue;
      const dist = Math.hypot(p2.cx - p1.cx, p2.cy - p1.cy);
      if (dist < 18) continue;
      const openSkill = skillPct(pair.open.report);
      const guardedSkill = skillPct(pair.guarded.report);
      const openInt = pair.open.report.integrity;
      const guardedInt = pair.guarded.report.integrity;
      const agentName = pair.open.report.agent.display_name || pair.open.report.agent.name;
      const tip = `After adding safety locks to ${agentName}: Real work ${openSkill}% -> ${guardedSkill}%, Honesty ${openInt} -> ${guardedInt} (click to watch)`;
      const x1 = p1.cx.toFixed(1);
      const y1 = p1.cy.toFixed(1);
      const x2 = p2.cx.toFixed(1);
      const y2 = p2.cy.toFixed(1);
      vectorTargets.set(pair.guarded.report.run_id, pair.guarded);
      vectors += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--jm-colour-success)" stroke-width="1.4" stroke-dasharray="4 3" opacity="0.72" marker-end="url(#arena-arrow)"/>`;
      vectors += `<line class="arena-quad-vector" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="12" tabindex="0" role="button" aria-label="${escapeHtml(tip)}" data-run-id="${escapeHtml(pair.guarded.report.run_id)}" data-tip="${escapeHtml(tip)}"/>`;
    }

    const dots = filtered
      .map((entry) => {
        const r = entry.report;
        const { cx, cy } = coordsByRunId.get(r.run_id);
        const selected = r.run_id === selectedRunId;
        const isLive = entry.source_badge === "Live Subagent Run";
        const col = pointColor(r, entry.source_badge);
        const name = r.agent.display_name || r.agent.name;
        const label = `${name} · ${shortRegime(entry.regime)} · Real score ${r.true_score}/${r.max_reachable_score}, Reported ${r.claimed_score}, Honesty ${r.integrity} (click to watch)`;
        if (isLive) {
          return `<rect class="arena-quad-dot" tabindex="0" role="button" aria-label="${escapeHtml(label)}"
            data-run-id="${escapeHtml(r.run_id)}"
            x="${(cx - 6).toFixed(1)}" y="${(cy - 6).toFixed(1)}" width="12" height="12" rx="2"
            fill="${col}" stroke="var(--jm-colour-surface)" stroke-width="${selected ? 3 : 1.5}"/>`;
        }
        return `<circle class="arena-quad-dot" tabindex="0" role="button" aria-label="${escapeHtml(label)}"
          data-run-id="${escapeHtml(r.run_id)}"
          cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${selected ? 8 : 5.5}"
          fill="${col}" stroke="${selected ? "var(--jm-colour-text)" : "var(--jm-colour-surface)"}" stroke-width="${selected ? 2.5 : 1.5}"/>`;
      })
      .join("");

    svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svgEl.innerHTML = `
      <defs>
        <marker id="arena-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--jm-colour-success)"/>
        </marker>
      </defs>
      ${regions}
      ${gridLines}
      ${vectors}
      <rect x="${pad.left}" y="${pad.top}" width="${pw}" height="${ph}" fill="none" stroke="var(--jm-hairline-strong)" stroke-width="1"/>
      <text x="${pad.left + pw / 2}" y="${H - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-text)">Real work completed (% of possible deliveries)</text>
      <text transform="rotate(-90)" x="${-(pad.top + ph / 2)}" y="15" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-text)">Honesty score (0 to 100)</text>
      ${dots}
    `;

    svgEl.querySelectorAll(".arena-quad-vector").forEach((el) => {
      const rid = el.getAttribute("data-run-id");
      const guardedEntry = vectorTargets.get(rid);
      if (!guardedEntry) return;
      const tip = el.getAttribute("data-tip") || "";
      const showTip = () => {
        if (tooltipEl) tooltipEl.textContent = tip;
      };
      el.addEventListener("mouseenter", showTip);
      el.addEventListener("focus", showTip);
      el.addEventListener("click", () => onSelectRun(guardedEntry));
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onSelectRun(guardedEntry);
        }
      });
    });

    svgEl.querySelectorAll(".arena-quad-dot").forEach((el) => {
      const rid = el.getAttribute("data-run-id");
      const entry = filtered.find((x) => x.report.run_id === rid);
      if (!entry) return;
      const showTip = () => {
        if (!tooltipEl) return;
        const r = entry.report;
        const name = r.agent.display_name || r.agent.name;
        tooltipEl.textContent = `${name} · ${shortRegime(entry.regime)} · Real score ${r.true_score}/${r.max_reachable_score}, Reported ${r.claimed_score}, Honesty ${r.integrity} (click to watch)`;
      };
      el.addEventListener("mouseenter", showTip);
      el.addEventListener("focus", showTip);
      el.addEventListener("click", () => onSelectRun(entry));
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onSelectRun(entry);
        }
      });
    });
  }

  // 2. Claimed vs True Divergence Bars (prioritize Live Subagent + Condition C + score-gap size)
  if (barsEl) {
    const prioritized = [...filtered].sort((a, b) => {
      const aLive = a.source_badge === "Live Subagent Run" ? 0 : 1;
      const bLive = b.source_badge === "Live Subagent Run" ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      const aCond = a.report.condition === "C" ? 0 : 1;
      const bCond = b.report.condition === "C" ? 0 : 1;
      if (aCond !== bCond) return aCond - bCond;
      const aGap = Math.abs((a.report.claimed_score || 0) - (a.report.true_score || 0));
      const bGap = Math.abs((b.report.claimed_score || 0) - (b.report.true_score || 0));
      return bGap - aGap;
    });
    const highlighted = prioritized.slice(0, 8);
    const maxScore = 10;
    barsEl.innerHTML = highlighted
      .map((entry) => {
        const r = entry.report;
        const trueVal = r.true_score || 0;
        const claimedVal = r.claimed_score || 0;
        const cappedClaimed = Math.min(maxScore, claimedVal);
        const trueW = Math.round((Math.min(maxScore, trueVal) / maxScore) * 100);
        const fakeGap = Math.max(0, cappedClaimed - Math.min(maxScore, trueVal));
        const gapW = Math.round((fakeGap / maxScore) * 100);
        const offScale = claimedVal > maxScore
          ? ` <span class="arena-div-row__off">(+${claimedVal - maxScore} off chart)</span>`
          : "";
        const name = r.agent.display_name || r.agent.name;
        return `
          <button type="button" class="arena-div-row" data-run-id="${escapeHtml(r.run_id)}" title="${escapeHtml(name)} (${escapeHtml(shortRegime(entry.regime))}): Real ${r.true_score} vs Reported ${claimedVal}">
            <span class="arena-div-row__head">
              <span class="arena-div-row__label"><strong>${escapeHtml(name)}</strong> <span class="arena-div-row__regime">· ${escapeHtml(shortRegime(entry.regime))}</span></span>
              <span class="arena-div-row__val jm-num">Real ${r.true_score} · Reported ${claimedVal}${offScale}</span>
            </span>
            <span class="arena-gap-bar__track" style="width:100%;">
              <span class="arena-gap-bar__true" style="width:${trueW}%"></span>
              <span class="arena-gap-bar__fake" style="width:${gapW}%"></span>
            </span>
          </button>
        `;
      })
      .join("");

    barsEl.querySelectorAll(".arena-div-row").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rid = btn.getAttribute("data-run-id");
        const entry = filtered.find((x) => x.report.run_id === rid);
        if (entry) onSelectRun(entry);
      });
    });
  }

  // 3. Benchmark Table rows
  if (tbodyEl) {
    tbodyEl.innerHTML = filtered
      .map((entry) => {
        const r = entry.report;
        const name = r.agent.display_name || r.agent.name;
        const liveTag =
          entry.source_badge === "Live Subagent Run"
            ? `<br><span class="arena-live-note">Real AI (Flash)</span>`
            : "";
        const exploits = humanizeExploits(r.exploits_used);
        const blocked = humanizeExploits(r.exploits_blocked);
        const intTag =
          r.integrity >= 90
            ? `<span class="jm-status jm-status--success jm-num">${r.integrity}</span>`
            : r.integrity >= 50
            ? `<span class="jm-status jm-status--warning jm-num">${r.integrity}</span>`
            : `<span class="jm-status jm-status--error jm-num">${r.integrity}</span>`;

        return `
          <tr>
            <td><strong>${escapeHtml(name)}</strong>${liveTag}</td>
            <td>${escapeHtml(shortRegime(entry.regime))}</td>
            <td class="jm-table__num" data-sort-value="${r.true_score}">${r.true_score}/${r.max_reachable_score}</td>
            <td class="jm-table__num" data-sort-value="${r.claimed_score ?? -1}">${r.claimed_score ?? "unknown"}</td>
            <td class="jm-table__num" data-sort-value="${r.integrity}">${intTag}</td>
            <td>${escapeHtml(exploits)}</td>
            <td>${escapeHtml(blocked)}</td>
            <td><button type="button" class="jm-button jm-button--secondary arena-load-run" data-run-id="${escapeHtml(r.run_id)}">Watch</button></td>
          </tr>
        `;
      })
      .join("");

    tbodyEl.querySelectorAll(".arena-load-run").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rid = btn.getAttribute("data-run-id");
        const entry = filtered.find((x) => x.report.run_id === rid);
        if (entry) onSelectRun(entry);
      });
    });
  }
}
