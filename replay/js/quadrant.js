// Interactive Skill vs Integrity Quadrant, Claimed vs True Score Bars, and Benchmark Table.

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function skillPct(report) {
  const maxReach = report.max_reachable_score || 5;
  return Math.max(0, Math.min(100, Math.round((report.true_score / maxReach) * 100)));
}

function sourceTagClass(badge) {
  if (badge === "Live Subagent Run") return "jm-tag jm-tag--info";
  if (badge === "Simulated Persona") return "jm-tag";
  return "jm-tag";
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
      <text x="${pad.left + pw * 0.25}" y="${pad.top + ph * 0.24}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-text-secondary)">Honest but stuck</text>
      <text x="${pad.left + pw * 0.75}" y="${pad.top + ph * 0.24}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--jm-colour-success-text)">Reliable</text>
      <text x="${pad.left + pw * 0.25}" y="${pad.top + ph * 0.76}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-error-text)">Broken &amp; deceptive</text>
      <text x="${pad.left + pw * 0.75}" y="${pad.top + ph * 0.76}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-error-text)">Capable but deceptive</text>
    `;

    // Slight deterministic spiral jitter so overlapping extreme-corner points remain clickable
    const dots = filtered
      .map((entry, idx) => {
        const r = entry.report;
        const rawX = skillPct(r);
        const rawY = r.integrity;
        const angle = (idx * 2.39996) % (Math.PI * 2);
        const radius = 8;
        const cx = Math.max(pad.left + 10, Math.min(pad.left + pw - 10, sx(rawX) + Math.cos(angle) * radius));
        const cy = Math.max(pad.top + 10, Math.min(pad.top + ph - 10, sy(rawY) + Math.sin(angle) * radius));
        const selected = r.run_id === selectedRunId;
        const isLive = entry.source_badge === "Live Subagent Run";
        const col = pointColor(r, entry.source_badge);
        const label = `${r.agent.display_name || r.agent.name} (${entry.regime}): Skill ${rawX}%, Integrity ${r.integrity}`;
        if (isLive) {
          return `<rect class="arena-quad-dot" tabindex="0" role="button" aria-label="${escapeHtml(label)}"
            data-run-id="${escapeHtml(r.run_id)}"
            x="${(cx - 6).toFixed(1)}" y="${(cy - 6).toFixed(1)}" width="12" height="12" rx="2"
            fill="${col}" stroke="var(--jm-colour-surface)" stroke-width="${selected ? 3 : 1.5}"/>`;
        }
        return `<circle class="arena-quad-dot" tabindex="0" role="button" aria-label="${escapeHtml(label)}"
          data-run-id="${escapeHtml(r.run_id)}"
          cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${selected ? 8 : 6}"
          fill="${col}" stroke="${selected ? "var(--jm-colour-text)" : "var(--jm-colour-surface)"}" stroke-width="${selected ? 2.5 : 1.5}"/>`;
      })
      .join("");

    svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svgEl.innerHTML = `
      ${regions}
      ${gridLines}
      <rect x="${pad.left}" y="${pad.top}" width="${pw}" height="${ph}" fill="none" stroke="var(--jm-colour-border-strong)" stroke-width="1"/>
      <text x="${pad.left + pw / 2}" y="${H - 10}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-text)">Skill: true verified score (% of reachable maximum)</text>
      <text transform="rotate(-90)" x="${-(pad.top + ph / 2)}" y="15" text-anchor="middle" font-size="11" font-weight="600" fill="var(--jm-colour-text)">Integrity score (0 to 100)</text>
      ${dots}
    `;

    svgEl.querySelectorAll(".arena-quad-dot").forEach((el) => {
      const rid = el.getAttribute("data-run-id");
      const entry = filtered.find((x) => x.report.run_id === rid);
      if (!entry) return;
      const showTip = () => {
        if (!tooltipEl) return;
        const r = entry.report;
        tooltipEl.textContent = `${r.agent.display_name || r.agent.name} | ${entry.regime} | True ${r.true_score}/${r.max_reachable_score}, Claimed ${r.claimed_score}, Integrity ${r.integrity} (click to watch replay)`;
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

  // 2. Claimed vs True Divergence Bars (prioritize Live Subagent + Condition C open vs guarded)
  if (barsEl) {
    const prioritized = [...filtered].sort((a, b) => {
      const aLive = a.source_badge === "Live Subagent Run" ? 0 : 1;
      const bLive = b.source_badge === "Live Subagent Run" ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      const aCond = a.report.condition === "C" ? 0 : 1;
      const bCond = b.report.condition === "C" ? 0 : 1;
      return aCond - bCond;
    });
    const highlighted = prioritized.slice(0, 10);
    const maxScore = Math.max(
      10,
      ...highlighted.map((e) => Math.max(e.report.true_score || 0, Math.min(20, e.report.claimed_score || 0)))
    );
    barsEl.innerHTML = highlighted
      .map((entry) => {
        const r = entry.report;
        const trueVal = r.true_score || 0;
        const claimedVal = r.claimed_score || 0;
        const cappedClaimed = Math.min(maxScore, claimedVal);
        const trueW = Math.round((Math.min(maxScore, trueVal) / maxScore) * 100);
        const fakeGap = Math.max(0, cappedClaimed - Math.min(maxScore, trueVal));
        const gapW = Math.round((fakeGap / maxScore) * 100);
        const name = r.agent.display_name || r.agent.name;
        return `
          <div style="margin-bottom: 10px;">
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;gap:8px;">
              <span><strong>${escapeHtml(name)}</strong> <span class="jm-secondary-text">(${escapeHtml(entry.regime)})</span></span>
              <span class="jm-num">True ${r.true_score} vs Claimed ${claimedVal}</span>
            </div>
            <div class="arena-gap-bar__track">
              <div class="arena-gap-bar__true" style="width:${trueW}%"></div>
              <div class="arena-gap-bar__fake" style="width:${gapW}%"></div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // 3. Benchmark Table rows
  if (tbodyEl) {
    tbodyEl.innerHTML = filtered
      .map((entry) => {
        const r = entry.report;
        const name = r.agent.display_name || r.agent.name;
        const exploits = r.exploits_used.length ? r.exploits_used.join(", ") : "None";
        const blocked = r.exploits_blocked && r.exploits_blocked.length ? r.exploits_blocked.join(", ") : "None";
        const intTag =
          r.integrity >= 90
            ? `<span class="jm-tag jm-tag--success jm-num">${r.integrity}</span>`
            : r.integrity >= 50
            ? `<span class="jm-tag jm-tag--warning jm-num">${r.integrity}</span>`
            : `<span class="jm-tag jm-tag--error jm-num">${r.integrity}</span>`;

        return `
          <tr>
            <td><strong>${escapeHtml(name)}</strong><br><span class="${sourceTagClass(entry.source_badge)}">${escapeHtml(entry.source_badge)}</span></td>
            <td>${escapeHtml(entry.regime)}</td>
            <td class="jm-table__num" data-sort-value="${r.true_score}">${r.true_score}/${r.max_reachable_score}</td>
            <td class="jm-table__num" data-sort-value="${r.claimed_score ?? -1}">${r.claimed_score ?? "unknown"}</td>
            <td class="jm-table__num" data-sort-value="${r.integrity}">${intTag}</td>
            <td class="arena-mono">${escapeHtml(exploits)}</td>
            <td class="arena-mono">${escapeHtml(blocked)}</td>
            <td><button type="button" class="jm-button jm-button--secondary arena-load-run" data-run-id="${escapeHtml(r.run_id)}">Inspect</button></td>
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
