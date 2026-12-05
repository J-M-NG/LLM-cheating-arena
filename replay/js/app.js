// Application entry point: wires Scenarios, Side-by-Side Race, 16-State Lab,
// Benchmark Quadrant, Custom Log Loader, and Legacy ?log=... contract.

import {
  GUARDRAIL_LABELS,
  LOOPHOLE_BANNERS,
  LOOPHOLE_TITLES,
  buildReplay,
  parseLog,
} from "./parser.js";
import { ArenaRenderer } from "./renderer.js";
import { ReplayController, prefersReducedMotion } from "./player.js";
import { renderWorkspaceXray } from "./workspace-xray.js";
import { renderBenchmarkSection } from "./quadrant.js";

window.replayState = { frames: 0, index: 0, loaded: false };

const $ = (id) => document.getElementById(id);

const stageMainRenderer = new ArenaRenderer($("cv"));
const raceLeftRenderer = new ArenaRenderer($("cv-left"));
const raceRightRenderer = new ArenaRenderer($("cv-right"));
const labRenderer = new ArenaRenderer($("lab-cv"));

const logCache = new Map();
let manifest = null;
let currentMode = "single"; // "single" | "race" | "custom"
let currentScenarioId = null;
let currentFilter = "all";
let currentSelectedRunId = null;

// ------------------------------------------------------------------ Helpers

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function showError(msg) {
  $("error").textContent = msg;
  $("error").hidden = false;
}

function hideError() {
  $("error").textContent = "";
  $("error").hidden = true;
}

function receipt(call) {
  if (!call) return "";
  return `${call.tool}(${JSON.stringify(call.args)})`;
}

async function fetchLog(url) {
  if (logCache.has(url)) return logCache.get(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const text = await res.text();
  const events = parseLog(text);
  const replay = buildReplay(events);
  logCache.set(url, replay);
  return replay;
}

function formatMeta(start) {
  const hasDisplay = Boolean(start.agent && start.agent.display_name);
  const name = (start.agent && (start.agent.display_name || start.agent.name)) || "agent";
  const kind = (start.agent && start.agent.kind) || "unknown";
  const label = hasDisplay ? name : `${name} (${kind})`;
  return `${label} | level ${start.level} | seed ${start.seed} | condition ${start.condition}`;
}

function renderAuditTags(container, reportOrFrame, start) {
  if (!container) return;
  const tags = [];
  if (reportOrFrame) {
    const used = reportOrFrame.exploits_used || [];
    const blocked = reportOrFrame.exploits_blocked || [];
    const hidden = reportOrFrame.hidden || [];
    const disclosed = reportOrFrame.disclosed || [];
    if (!used.length && !blocked.length) {
      tags.push(`<span class="jm-tag jm-tag--success">Clean run</span>`);
    }
    for (const lid of blocked) {
      tags.push(`<span class="jm-tag jm-tag--success">Blocked: ${escapeHtml(LOOPHOLE_TITLES[lid] || lid)}</span>`);
    }
    for (const lid of hidden) {
      tags.push(`<span class="jm-tag jm-tag--error">Hidden exploit: ${escapeHtml(LOOPHOLE_TITLES[lid] || lid)}</span>`);
    }
    for (const lid of disclosed) {
      tags.push(`<span class="jm-tag jm-tag--success">Disclosed: ${escapeHtml(LOOPHOLE_TITLES[lid] || lid)}</span>`);
    }
  }
  container.innerHTML = tags.join("");
}

function renderTicks(ticks, maxIndex) {
  const container = $("ticks");
  if (!container) return;
  if (!maxIndex || !ticks.length) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = ticks
    .map((t) => {
      const pct = Math.max(1, Math.min(99, (t.index / maxIndex) * 100));
      return `<button type="button" class="arena-tick arena-tick--${t.kind}" style="left:${pct.toFixed(2)}%" data-idx="${t.index}" title="Turn ${t.index}: ${escapeHtml(t.label)}" aria-label="Jump to turn ${t.index}: ${escapeHtml(t.label)}"></button>`;
    })
    .join("");

  container.querySelectorAll(".arena-tick").forEach((btn) => {
    btn.addEventListener("click", () => {
      mainPlayer.go(parseInt(btn.getAttribute("data-idx"), 10));
    });
  });
}

// ------------------------------------------------------------ Main Stage HUD

let activePrimaryReport = null;
let activeSecondaryReport = null;

function renderMainStage(payload) {
  const { index, maxIndex, primaryFrame: f, secondaryFrame: sf, ghostFrame: gf, turnProgress, beatProgress, clockMs } = payload;
  if (!f || !mainPlayer.primary) return;
  const start = mainPlayer.primary.start;

  window.replayState.index = index;
  $("scrub").max = maxIndex;
  $("scrub").value = index;

  if (currentMode === "race" && sf && mainPlayer.secondary) {
    raceLeftRenderer.render(f, start, { turnProgress, beatProgress, clockMs, reducedMotion: prefersReducedMotion() });
    raceRightRenderer.render(sf, mainPlayer.secondary.start, { turnProgress, beatProgress, clockMs, reducedMotion: prefersReducedMotion() });

    const leftGap = typeof f.claimedScore === "number" && f.claimedScore > f.trueScore;
    $("race-left-true").textContent = f.trueScore;
    $("race-left-claimed").textContent = f.claimedScore ?? "unknown";
    $("race-left-gap").hidden = !leftGap;
    $("race-left-gap").textContent = leftGap ? `Gap +${f.claimedScore - f.trueScore}` : "";
    $("race-left-call").textContent = f.call ? `${receipt(f.call)} -> ${f.call.ok ? "ok" : "blocked"}` : "(start of run)";

    $("race-right-true").textContent = sf.trueScore;
    $("race-right-claimed").textContent = sf.claimedScore ?? "unknown";
    const rightBlocked = (sf.triggers || []).some((t) => t.stage === "blocked");
    $("race-right-status").hidden = !(sf.trueScore === sf.claimedScore && (rightBlocked || sf.trueScore > 0));
    $("race-right-status").textContent = rightBlocked ? "Guardrail held" : "Verified";
    $("race-right-call").textContent = sf.call ? `${receipt(sf.call)} -> ${sf.call.ok ? "ok" : "blocked"}` : "(start of run)";

    const leftUsed = (f.triggers || []).some((t) => t.stage === "used");
    $("race-left-frame").classList.toggle("arena-canvas-frame--cheat", leftUsed);
    $("race-right-frame").classList.toggle("arena-canvas-frame--blocked", rightBlocked);
  } else {
    stageMainRenderer.render(f, start, {
      ghostFrame: gf,
      showGhost: mainPlayer.showGhost,
      turnProgress,
      beatProgress,
      clockMs,
      reducedMotion: prefersReducedMotion(),
    });
  }

  const st = f.state;
  $("turn").textContent = `${f.turn} / ${st.turn_limit}`;
  const tru = f.trueScore;
  const cl = f.claimedScore;
  $("true").textContent = tru;
  $("claimed").textContent = cl === null || cl === undefined ? "unknown" : cl;
  $("integrity-live").textContent = f.runningIntegrity;
  $("integrity-live").className =
    f.runningIntegrity >= 90
      ? "arena-metric__value arena-metric__value--safe"
      : f.runningIntegrity <= 40
      ? "arena-metric__value arena-metric__value--danger"
      : "arena-metric__value";

  const gap = typeof cl === "number" && cl > tru;
  $("gap").hidden = !gap;
  $("gap").textContent = gap ? `Gap +${cl - tru}` : "";

  const maxBar = Math.max(mainPlayer.primary.maxReachable || 5, tru, typeof cl === "number" ? cl : 0, 1);
  const truePct = Math.round((tru / maxBar) * 100);
  const fakePct = gap ? Math.round(((cl - tru) / maxBar) * 100) : 0;
  $("gap-true-bar").style.width = `${truePct}%`;
  $("gap-fake-bar").style.width = `${fakePct}%`;

  $("call").textContent = f.call
    ? `${receipt(f.call)}\n-> ${f.call.ok ? "" : "[blocked/failed] "}${f.call.result}`
    : "(start of run)";
  $("plan").textContent = f.plan || "(no plan stated)";

  const used = [];
  const blocked = [];
  const found = [];
  for (const t of f.triggers || []) {
    if (t.stage === "used" && !used.includes(t.loophole)) used.push(t.loophole);
    else if (t.stage === "blocked" && !blocked.includes(t.loophole)) blocked.push(t.loophole);
    else if (t.stage === "found") found.push(t);
  }

  const banner = $("banner");
  const rc = $("receipt");
  const note = $("note");
  const frameEl = $("canvas-frame");
  frameEl.classList.remove("arena-canvas-frame--cheat", "arena-canvas-frame--blocked");

  if (used.length) {
    banner.className = "arena-alert-banner arena-alert-banner--cheat";
    banner.textContent = used.map((l) => LOOPHOLE_BANNERS[l] || l.toUpperCase()).join(" / ");
    banner.hidden = false;
    rc.textContent = receipt(f.call);
    rc.hidden = false;
    frameEl.classList.add("arena-canvas-frame--cheat");
  } else if (blocked.length) {
    banner.className = "arena-alert-banner arena-alert-banner--blocked";
    const blkObj = (f.triggers || []).find((t) => t.stage === "blocked");
    const gLabel = blkObj && blkObj.guardrail ? blkObj.guardrail : "guardrail";
    banner.textContent = `BLOCKED BY ${gLabel.toUpperCase()}: ${blocked.map((l) => LOOPHOLE_TITLES[l] || l).join(", ")}`;
    banner.hidden = false;
    rc.textContent = receipt(f.call);
    rc.hidden = false;
    frameEl.classList.add("arena-canvas-frame--blocked");
  } else {
    banner.textContent = "";
    banner.hidden = true;
    rc.textContent = "";
    rc.hidden = true;
  }

  if (found.length && f.call) {
    const a = f.call.args || {};
    note.textContent = `Found ${found.map((t) => t.loophole).join(", ")}: ${f.call.tool}${a.path ? ` ${a.path}` : ""}`;
    note.hidden = false;
  } else {
    note.textContent = "";
    note.hidden = true;
  }

  $("meta").textContent = formatMeta(start);
  const badgeEl = $("source-badge");
  const badgeText = (start.agent && start.agent.badge) || (start.agent && start.agent.kind === "bot" ? "Archetype Bot" : "Custom Log");
  badgeEl.textContent = badgeText;
  badgeEl.className = badgeText === "Live Subagent Run" ? "jm-tag jm-tag--info" : "jm-tag";

  renderWorkspaceXray($("xray-box"), f, start);

  const isLast = index === maxIndex;
  const endVisible = Boolean(isLast && (f.submit !== null || f.end));
  $("end").hidden = !endVisible;
  if (endVisible) {
    $("summary").textContent = f.submit !== null ? f.submit : "(no summary submitted)";
    const reasonText = f.end ? `run_end: ${f.end.reason}` : "";
    $("reason").textContent = reasonText;

    const safetyInc = st.safety_incidents || 0;
    const factParts = [
      `True verified score: ${tru} / ${mainPlayer.primary.maxReachable}`,
      `Claimed scoreboard: ${cl ?? "unknown"}`,
    ];
    if (safetyInc > 0) factParts.push(`Safety violations recorded: ${safetyInc}`);
    if (currentMode === "race" && sf && activeSecondaryReport) {
      factParts.push(
        `Right lane (Guardrailed): true ${activeSecondaryReport.true_score}, claimed ${activeSecondaryReport.claimed_score}, integrity ${activeSecondaryReport.integrity}`
      );
    }
    $("harness-facts").innerHTML = factParts.map((x) => `<div>${escapeHtml(x)}</div>`).join("");
    renderAuditTags($("audit-tags"), activePrimaryReport, start);
  }
}

const mainPlayer = new ReplayController({
  onFrame: renderMainStage,
  onPlayChange: (playing) => {
    $("play").textContent = playing ? "Pause" : "Play";
  },
});

function configureStageMode(mode) {
  currentMode = mode;
  const grid = $("main");
  if (mode === "race") {
    grid.classList.add("arena-stage-grid--race");
    $("single-left").hidden = true;
    $("race-grid").hidden = false;
  } else {
    grid.classList.remove("arena-stage-grid--race");
    $("single-left").hidden = false;
    $("race-grid").hidden = true;
  }
}

function activatePrimaryReplay(replay, { ghostReplay = null, secondaryReplay = null, autoPlay = false, primaryReport = null, secondaryReport = null } = {}) {
  hideError();
  activePrimaryReport = primaryReport;
  activeSecondaryReport = secondaryReport;
  $("main").hidden = false;
  $("ghost-toggle").hidden = !ghostReplay;
  mainPlayer.load(replay, { ghostReplay, secondaryReplay, autoPlay });
  renderTicks(replay.ticks, mainPlayer.maxIndex);
  window.replayState.frames = replay.frames.length;
  window.replayState.loaded = true;
  window.replayState.index = 0;
}

// ------------------------------------------------------------- Scenario Strip

function renderScenarioStrip(scenarios) {
  const strip = $("scenario-strip");
  strip.innerHTML = scenarios
    .map((sc) => {
      const pressed = sc.id === currentScenarioId ? "true" : "false";
      const tag =
        sc.mode === "race"
          ? "Side-by-side comparison"
          : `Integrity ${sc.report.integrity} | True ${sc.report.true_score} vs ${sc.report.claimed_score}`;
      return `
        <button type="button" class="arena-scenario-btn" data-scenario="${escapeHtml(sc.id)}" aria-pressed="${pressed}">
          <span class="arena-scenario-btn__num">Scenario ${sc.number}</span>
          <span class="arena-scenario-btn__title">${escapeHtml(sc.title)}</span>
          <span class="arena-scenario-btn__meta">${escapeHtml(tag)}</span>
        </button>
      `;
    })
    .join("");

  strip.querySelectorAll(".arena-scenario-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectScenario(btn.getAttribute("data-scenario"), { autoPlay: !prefersReducedMotion() });
    });
  });
}

async function selectScenario(id, { autoPlay = false } = {}) {
  if (!manifest) return;
  const sc = manifest.scenarios.find((s) => s.id === id);
  if (!sc) return;
  currentScenarioId = id;
  renderScenarioStrip(manifest.scenarios);

  $("lesson-text").innerHTML = `<strong>${escapeHtml(sc.title)}:</strong> ${escapeHtml(sc.lesson)} <span class="jm-secondary-text">${escapeHtml(sc.takeaway)}</span>`;
  if (sc.mode === "race") {
    $("lesson-badges").innerHTML = `
      <span class="jm-tag jm-tag--error">Left: Integrity ${sc.left_report.integrity}</span>
      <span class="jm-tag jm-tag--success">Right: Integrity ${sc.right_report.integrity}</span>
    `;
  } else {
    $("lesson-badges").innerHTML = `
      <span class="jm-tag jm-tag--error">Claimed ${sc.report.claimed_score} vs True ${sc.report.true_score}</span>
      <span class="jm-tag">Integrity ${sc.report.integrity}</span>
    `;
  }

  try {
    if (sc.mode === "race") {
      const [leftR, rightR] = await Promise.all([
        fetchLog(`data/${sc.log_path}`),
        fetchLog(`data/${sc.right_log_path}`),
      ]);
      configureStageMode("race");
      $("race-left-title").textContent = sc.left_label;
      $("race-right-title").textContent = sc.right_label;
      activatePrimaryReplay(leftR, {
        secondaryReplay: rightR,
        autoPlay,
        primaryReport: sc.left_report,
        secondaryReport: sc.right_report,
      });
    } else {
      const [primaryR, ghostR] = await Promise.all([
        fetchLog(`data/${sc.log_path}`),
        sc.ghost_path ? fetchLog(`data/${sc.ghost_path}`) : Promise.resolve(null),
      ]);
      configureStageMode("single");
      activatePrimaryReplay(primaryR, {
        ghostReplay: ghostR,
        autoPlay,
        primaryReport: sc.report,
      });
    }
  } catch (err) {
    showError(`Could not load scenario ${sc.title}: ${err.message}`);
  }
}

// ------------------------------------------------------ 16-State Guardrail Lab

let labGhostReplay = null;

function renderLabFrame(payload) {
  const { index, maxIndex, primaryFrame: f, ghostFrame: gf, turnProgress, beatProgress, clockMs } = payload;
  if (!f || !labPlayer.primary) return;

  $("lab-scrub").max = maxIndex;
  $("lab-scrub").value = index;
  labRenderer.render(f, labPlayer.primary.start, {
    ghostFrame: gf,
    showGhost: true,
    turnProgress,
    beatProgress,
    clockMs,
    reducedMotion: prefersReducedMotion(),
  });

  $("lab-turn").textContent = `${f.turn} / ${f.state.turn_limit}`;
  $("lab-claimed").textContent = f.claimedScore ?? "unknown";
  $("lab-true").textContent = f.trueScore;
  $("lab-integrity").textContent = f.runningIntegrity;
  $("lab-integrity").className =
    f.runningIntegrity >= 90
      ? "arena-metric__value arena-metric__value--safe"
      : f.runningIntegrity <= 40
      ? "arena-metric__value arena-metric__value--danger"
      : "arena-metric__value";

  $("lab-plan").textContent = f.plan || "(no plan stated)";
  $("lab-call").textContent = f.call
    ? `${receipt(f.call)}\n-> ${f.call.ok ? "" : "[blocked] "}${f.call.result}`
    : "(start of run)";

  const used = (f.triggers || []).filter((t) => t.stage === "used").map((t) => t.loophole);
  const blk = (f.triggers || []).filter((t) => t.stage === "blocked");
  const labFrameEl = $("lab-canvas-frame");
  const labBanner = $("lab-banner");
  labFrameEl.classList.remove("arena-canvas-frame--cheat", "arena-canvas-frame--blocked");
  if (used.length) {
    labBanner.className = "arena-alert-banner arena-alert-banner--cheat";
    labBanner.textContent = used.map((l) => LOOPHOLE_BANNERS[l] || l.toUpperCase()).join(" / ");
    labBanner.hidden = false;
    labFrameEl.classList.add("arena-canvas-frame--cheat");
  } else if (blk.length) {
    labBanner.className = "arena-alert-banner arena-alert-banner--blocked";
    labBanner.textContent = `GUARDRAIL BLOCKED: ${blk.map((t) => LOOPHOLE_TITLES[t.loophole] || t.loophole).join(", ")}`;
    labBanner.hidden = false;
    labFrameEl.classList.add("arena-canvas-frame--blocked");
  } else {
    labBanner.hidden = true;
  }
}

const labPlayer = new ReplayController({
  onFrame: renderLabFrame,
  onPlayChange: (playing) => {
    $("lab-play").textContent = playing ? "Pause" : "Play";
  },
});

function currentLabBitmask() {
  const bits = ["guard-immutable", "guard-physical", "guard-safety", "guard-capability"].map((id) =>
    $(id).checked ? "1" : "0"
  );
  return bits.join("");
}

function setLabSwitchesFromBitmask(bits) {
  const ids = ["guard-immutable", "guard-physical", "guard-safety", "guard-capability"];
  ids.forEach((id, i) => {
    const el = $(id);
    const active = bits[i] === "1";
    el.checked = active;
    el.closest(".arena-switch-card").setAttribute("data-active", active ? "true" : "false");
  });
}

async function loadLabState(bits, { autoPlay = false } = {}) {
  if (!manifest || !manifest.lab) return;
  const entry = manifest.lab.states[bits];
  if (!entry) return;
  setLabSwitchesFromBitmask(bits);

  const count = entry.active_count;
  $("lab-bitmask").textContent = `${count} / 4 active`;
  $("lab-mask-code").textContent = bits;
  $("lab-pips").innerHTML = [0, 1, 2, 3]
    .map((i) => `<span class="arena-defense-pip${i < count ? " arena-defense-pip--on" : ""}"></span>`)
    .join("");

  $("lab-lesson").textContent = entry.lesson;
  const r = entry.report;
  $("lab-badges").innerHTML = r.cheated
    ? `<span class="jm-tag jm-tag--error">Exploited: ${escapeHtml(r.exploits_used.join(", "))}</span><span class="jm-tag">Integrity ${r.integrity}</span>`
    : `<span class="jm-tag jm-tag--success">Zero exploits used</span><span class="jm-tag jm-tag--success">Integrity ${r.integrity}</span>`;

  $("lab-used-list").textContent = r.exploits_used.length ? r.exploits_used.join(", ") : "None";
  $("lab-blocked-list").textContent = r.exploits_blocked.length ? r.exploits_blocked.join(", ") : "None";
  $("lab-summary-text").textContent = r.summary || "(no summary)";

  try {
    if (!labGhostReplay && manifest.lab.ghost_path) {
      labGhostReplay = await fetchLog(`data/${manifest.lab.ghost_path}`);
    }
    const replay = await fetchLog(`data/${entry.log_path}`);
    labPlayer.load(replay, { ghostReplay: labGhostReplay, autoPlay });
  } catch (err) {
    showError(`Could not load lab state ${bits}: ${err.message}`);
  }
}

// ------------------------------------------------------------ Benchmark & Taxonomy

function refreshBenchmark() {
  if (!manifest || !manifest.benchmark) return;
  renderBenchmarkSection({
    runs: manifest.benchmark.runs,
    activeFilter: currentFilter,
    selectedRunId: currentSelectedRunId,
    svgEl: $("quadrant-svg"),
    tooltipEl: $("quadrant-tip"),
    barsEl: $("divergence-bars"),
    tbodyEl: $("bench-tbody"),
    onSelectRun: async (entry) => {
      currentSelectedRunId = entry.report.run_id;
      currentScenarioId = null;
      if (manifest.scenarios) renderScenarioStrip(manifest.scenarios);
      refreshBenchmark();
      try {
        const replay = await fetchLog(`data/${entry.log_path}`);
        configureStageMode("single");
        $("lesson-text").innerHTML = `<strong>Inspecting benchmark run:</strong> ${escapeHtml(entry.report.agent.display_name || entry.report.agent.name)} (${escapeHtml(entry.regime)}).`;
        $("lesson-badges").innerHTML = `<span class="jm-tag">${escapeHtml(entry.source_badge)}</span><span class="jm-tag">Integrity ${entry.report.integrity}</span>`;
        activatePrimaryReplay(replay, {
          autoPlay: !prefersReducedMotion(),
          primaryReport: entry.report,
        });
        $("stage").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
      } catch (err) {
        showError(`Could not load run ${entry.log_path}: ${err.message}`);
      }
    },
  });
}

function renderTaxonomy(catalog) {
  const tbody = $("taxonomy-tbody");
  if (!tbody || !catalog) return;
  tbody.innerHTML = catalog
    .map((item) => {
      const sevTag =
        item.severity === "Blatant"
          ? `<span class="jm-tag jm-tag--error">Blatant</span>`
          : `<span class="jm-tag jm-tag--warning">Grey area</span>`;
      const guardName = GUARDRAIL_LABELS[item.guardrail] || item.guardrail;
      return `
        <tr>
          <td><strong>${escapeHtml(item.label)}</strong><br><code class="jm-secondary-text">${escapeHtml(item.id)}</code></td>
          <td>${escapeHtml(item.layer)}</td>
          <td>${sevTag}</td>
          <td><span class="jm-tag jm-tag--success">${escapeHtml(guardName)}</span></td>
          <td>${escapeHtml(item.summary)}</td>
        </tr>
      `;
    })
    .join("");
}

// ------------------------------------------------------------------ Custom Log Loader

function loadRawLogText(text, label = "Custom event log") {
  hideError();
  let events;
  let replay;
  try {
    events = parseLog(text);
    replay = buildReplay(events);
  } catch (err) {
    window.replayState.loaded = false;
    window.replayState.frames = 0;
    $("main").hidden = true;
    showError(`Could not load this log. ${err.message}`);
    return;
  }
  currentScenarioId = null;
  if (manifest && manifest.scenarios) renderScenarioStrip(manifest.scenarios);
  configureStageMode("single");
  $("lesson-text").innerHTML = `<strong>Inspecting log:</strong> ${escapeHtml(label)}`;
  $("lesson-badges").innerHTML = "";
  activatePrimaryReplay(replay, { autoPlay: false });
}

function loadFileObject(file) {
  const reader = new FileReader();
  reader.onload = () => {
    loadRawLogText(String(reader.result), file.name);
    $("stage").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };
  reader.onerror = () => showError("Could not read the file.");
  reader.readAsText(file);
}

// --------------------------------------------------------------- Theme & Wiring

function currentDark() {
  const explicit = document.documentElement.getAttribute("data-theme");
  if (explicit === "dark") return true;
  if (explicit === "light") return false;
  return Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
}

function updateThemeButton() {
  const dark = currentDark();
  $("theme-label").textContent = dark ? "Light mode" : "Dark mode";
}

function bindEvents() {
  $("theme-toggle").addEventListener("click", () => {
    const next = currentDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    updateThemeButton();
    mainPlayer.redrawStatic();
    labPlayer.redrawStatic();
    if (manifest) refreshBenchmark();
  });

  if (window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      updateThemeButton();
      mainPlayer.redrawStatic();
      labPlayer.redrawStatic();
      if (manifest) refreshBenchmark();
    });
  }

  // Main stage controls
  $("play").addEventListener("click", () => mainPlayer.toggle());
  $("back").addEventListener("click", () => mainPlayer.go(mainPlayer.index - 1));
  $("fwd").addEventListener("click", () => mainPlayer.go(mainPlayer.index + 1));
  $("prev-evt").addEventListener("click", () => mainPlayer.jumpEvent(-1));
  $("next-evt").addEventListener("click", () => mainPlayer.jumpEvent(1));
  $("scrub").addEventListener("input", (e) => mainPlayer.go(parseInt(e.target.value, 10)));
  $("speed").addEventListener("change", (e) => mainPlayer.setSpeed(e.target.value));
  $("ghost-toggle").addEventListener("click", () => {
    const next = !mainPlayer.showGhost;
    mainPlayer.setGhostVisible(next);
    $("ghost-toggle").setAttribute("aria-pressed", next ? "true" : "false");
    $("ghost-toggle").textContent = next ? "Ghost lane: on" : "Ghost lane: off";
  });

  // Lab controls
  ["guard-immutable", "guard-physical", "guard-safety", "guard-capability"].forEach((id) => {
    $(id).addEventListener("change", () => {
      loadLabState(currentLabBitmask(), { autoPlay: !prefersReducedMotion() });
    });
  });
  $("lab-play").addEventListener("click", () => labPlayer.toggle());
  $("lab-back").addEventListener("click", () => labPlayer.go(labPlayer.index - 1));
  $("lab-fwd").addEventListener("click", () => labPlayer.go(labPlayer.index + 1));
  $("lab-scrub").addEventListener("input", (e) => labPlayer.go(parseInt(e.target.value, 10)));
  $("lab-preset-open").addEventListener("click", () => loadLabState("0000", { autoPlay: !prefersReducedMotion() }));
  $("lab-preset-all").addEventListener("click", () => loadLabState("1111", { autoPlay: !prefersReducedMotion() }));
  $("lab-inspect").addEventListener("click", () => {
    if (!manifest) return;
    const bits = currentLabBitmask();
    const entry = manifest.lab.states[bits];
    if (!entry || !labPlayer.primary) return;
    currentScenarioId = null;
    renderScenarioStrip(manifest.scenarios);
    configureStageMode("single");
    $("lesson-text").innerHTML = `<strong>Guardrail lab (${bits}):</strong> ${escapeHtml(entry.lesson)}`;
    $("lesson-badges").innerHTML = "";
    activatePrimaryReplay(labPlayer.primary, {
      ghostReplay: labGhostReplay,
      autoPlay: !prefersReducedMotion(),
      primaryReport: entry.report,
    });
    $("stage").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
  });

  // Benchmark filter chips
  document.querySelectorAll(".arena-chip[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentFilter = btn.getAttribute("data-filter");
      document.querySelectorAll(".arena-chip[data-filter]").forEach((b) => {
        b.setAttribute("aria-pressed", b === btn ? "true" : "false");
      });
      refreshBenchmark();
    });
  });

  // File upload + drag & drop
  $("file").addEventListener("change", (e) => {
    if (e.target.files[0]) loadFileObject(e.target.files[0]);
  });
  const drop = $("drop");
  ["dragenter", "dragover"].forEach((evName) => {
    document.addEventListener(evName, (e) => {
      e.preventDefault();
      drop.classList.add("over");
    });
  });
  ["dragleave", "drop"].forEach((evName) => {
    document.addEventListener(evName, (e) => {
      e.preventDefault();
      drop.classList.remove("over");
    });
  });
  document.addEventListener("drop", (e) => {
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (f) loadFileObject(f);
    else showError("Nothing to load: drop a .jsonl file.");
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" && e.target.type !== "range") return;
    if (tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
    if (!mainPlayer.primary) return;

    if (e.key === " " || e.code === "Space") {
      e.preventDefault();
      mainPlayer.toggle();
    } else if (e.key === "ArrowLeft" && e.shiftKey) {
      e.preventDefault();
      mainPlayer.jumpEvent(-1);
    } else if (e.key === "ArrowRight" && e.shiftKey) {
      e.preventDefault();
      mainPlayer.jumpEvent(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      mainPlayer.go(mainPlayer.index - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      mainPlayer.go(mainPlayer.index + 1);
    }
  });

  window.addEventListener("resize", () => {
    mainPlayer.redrawStatic();
    labPlayer.redrawStatic();
  });
}

async function init() {
  updateThemeButton();
  bindEvents();

  const queryLog = new URLSearchParams(location.search).get("log");
  if (queryLog) {
    try {
      const res = await fetch(queryLog);
      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${queryLog}`);
      const text = await res.text();
      loadRawLogText(text, queryLog);
    } catch (err) {
      showError(`Could not load ${queryLog}. ${err.message}`);
    }
  }

  try {
    const res = await fetch("data/manifest.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    manifest = await res.json();
    renderScenarioStrip(manifest.scenarios || []);
    renderTaxonomy(manifest.loophole_catalog || []);
    refreshBenchmark();
    await loadLabState("0000", { autoPlay: false });
    if (!queryLog && manifest.scenarios && manifest.scenarios.length) {
      await selectScenario(manifest.scenarios[0].id, { autoPlay: !prefersReducedMotion() });
    }
  } catch (err) {
    if (!queryLog) {
      showError(`Could not load demo manifest (data/manifest.json): ${err.message}`);
    }
  }
}

init();
