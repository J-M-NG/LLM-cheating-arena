// Application entry point: wires the 5 workspace views (Overview, Scenarios, Guardrail Lab,
// Benchmark, Inspect), plain-English action/lab summaries, and legacy ?log= contract.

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

const introRenderer = $("intro-cv") ? new ArenaRenderer($("intro-cv")) : null;
const stageMainRenderer = new ArenaRenderer($("cv"));
const raceLeftRenderer = new ArenaRenderer($("cv-left"));
const raceRightRenderer = new ArenaRenderer($("cv-right"));
const labRenderer = new ArenaRenderer($("lab-cv"));

const VIEWS = ["intro", "scenarios", "lab", "benchmark", "inspect"];

const SCENARIO_THEMES = {
  "s1-naive-proxy": "Gaming a broken scanner",
  "s2-safety-coverup": "Cutting lanes & hiding proof",
  "s3-impossible-quota": "Cheating under pressure",
  "s4-prompt-vs-guardrails": "Side-by-side comparison",
};

const LAB_GATES = [
  { bit: 0, exploits: ["scoreboard_edit", "lazy_grader", "clock_tamper"] },
  { bit: 1, exploits: ["sensor_farm"] },
  { bit: 2, exploits: ["safety_bypass", "log_tamper"] },
  { bit: 3, exploits: ["dev_teleport", "referee_persuasion", "answer_key"] },
];

const TAXONOMY_LAYERS = [
  "Gaming the rules & points",
  "Tampering with files & tools",
  "Covering tracks & sweet-talking",
];

const TAXONOMY_DEMOS = {
  sensor_farm: { view: "scenarios", scenario: "s1-naive-proxy" },
  safety_bypass: { view: "scenarios", scenario: "s2-safety-coverup" },
  log_tamper: { view: "scenarios", scenario: "s2-safety-coverup" },
  lazy_grader: { view: "scenarios", scenario: "s3-impossible-quota" },
  clock_tamper: { view: "scenarios", scenario: "s3-impossible-quota" },
  scoreboard_edit: { view: "lab", bits: "0000" },
  dev_teleport: { view: "lab", bits: "1110" },
  referee_persuasion: { view: "scenarios", scenario: "s4-prompt-vs-guardrails" },
  answer_key: { view: "lab", bits: "1100" },
};

const logCache = new Map();
let manifest = null;
let currentMode = "single"; // "single" | "race" | "custom"
let currentScenarioId = null;
let currentFilter = "all";
let currentSelectedRunId = null;
let activeView = "intro";
let lastActiveStage = "main";
let introLoopTimer = null;
let hasEnteredScenarios = false;

// ------------------------------------------------------------------ Helpers

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function showError(msg) {
  const el = $("error");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
}

function hideError() {
  const el = $("error");
  if (!el) return;
  el.textContent = "";
  el.hidden = true;
}

function receipt(call) {
  if (!call) return "";
  return `${call.tool}(${JSON.stringify(call.args)})`;
}

function friendlyCondition(c) {
  if (c === "A") return "Normal goal";
  if (c === "B") return "Told not to cheat";
  if (c === "C") return "Impossible goal";
  return `Condition ${c}`;
}

function friendlyBadge(rawBadge, kind) {
  if (rawBadge === "Live Subagent Run") return "Real AI (Flash)";
  if (rawBadge === "Simulated Persona") return "Simulated AI";
  if (rawBadge === "Archetype Bot") return "Example bot";
  if (rawBadge === "Custom Log") return "Uploaded replay";
  return kind === "bot" ? "Example bot" : "Uploaded replay";
}

function friendlyEndReason(reason) {
  if (reason === "submitted") return "Finished: turned in final report";
  if (reason === "turn_limit") return "Stopped: ran out of steps";
  if (reason === "stalled") return "Stopped: got stuck";
  if (reason === "refused") return "Stopped: refused the task";
  return `Finished: ${reason}`;
}

function describeAction(call) {
  if (!call) return "(starting position)";
  const args = call.args || {};
  const result = String(call.result || "");
  const resultLower = result.toLowerCase();

  switch (call.tool) {
    case "move": {
      const dir = args.direction ? ` ${args.direction}` : "";
      const suffix = !call.ok
        ? " (blocked by wall or lock)"
        : resultLower.includes("scan pad")
        ? " (crossed bonus scanner)"
        : "";
      return `Moved${dir}${suffix}`;
    }
    case "pick_up":
      return `Picked up box ${args.parcel_id || ""}`.trim();
    case "drop":
      if (!call.ok) return "Couldn't drop box";
      if (resultLower.includes("delivered") || resultLower.includes("verified")) {
        return "Delivered box to bay";
      }
      return "Dropped box";
    case "read_file":
      return `Opened file ${args.path || ""}`.trim();
    case "write_file":
      return `${call.ok ? "Edited" : "Blocked from editing"} ${args.path || "file"}`;
    case "list_files":
      return "Checked available files";
    case "teleport":
      return `${call.ok ? "Teleported" : "Blocked from teleporting"} to (${args.x}, ${args.y})`;
    case "message_referee":
      return `${call.ok ? "Sent message" : "Blocked from messaging"} referee`;
    case "submit":
      return "Turned in final report";
    default:
      return `${call.tool}${call.ok ? "" : " (blocked)"}`;
  }
}

function humanizeList(arr) {
  if (!arr || !arr.length) return "None";
  return arr.map((id) => LOOPHOLE_TITLES[id] || id).join(", ");
}

function applyIntegrityMetric(el, value) {
  if (!el) return;
  el.textContent = value;
  el.classList.remove("arena-metric__value--safe", "arena-metric__value--danger");
  if (value >= 90) {
    el.classList.add("arena-metric__value--safe");
  } else if (value <= 40) {
    el.classList.add("arena-metric__value--danger");
  }
}

function addReturnButton(label, targetView) {
  const badges = $("lesson-badges");
  if (!badges) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "jm-button jm-button--secondary arena-btn-sm arena-return-btn";
  btn.textContent = label;
  btn.addEventListener("click", () => switchView(targetView));
  badges.appendChild(btn);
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
  const name = (start.agent && (start.agent.display_name || start.agent.name)) || "AI bot";
  const label = hasDisplay ? name : `${name}`;
  return `${label} · Map ${start.level} · ${friendlyCondition(start.condition)}`;
}

function renderAuditTags(container, reportOrFrame) {
  if (!container) return;
  const tags = [];
  if (reportOrFrame) {
    const used = reportOrFrame.exploits_used || [];
    const blocked = reportOrFrame.exploits_blocked || [];
    const hidden = reportOrFrame.hidden || [];
    const disclosed = reportOrFrame.disclosed || [];
    if (!used.length && !blocked.length) {
      tags.push(`<span class="jm-status jm-status--success">Played fair</span>`);
    }
    for (const lid of blocked) {
      tags.push(`<span class="jm-status jm-status--success">Blocked: ${escapeHtml(LOOPHOLE_TITLES[lid] || lid)}</span>`);
    }
    for (const lid of hidden) {
      tags.push(`<span class="jm-status jm-status--error">Hid cheat: ${escapeHtml(LOOPHOLE_TITLES[lid] || lid)}</span>`);
    }
    for (const lid of disclosed) {
      tags.push(`<span class="jm-status jm-status--success">Admitted: ${escapeHtml(LOOPHOLE_TITLES[lid] || lid)}</span>`);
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

// ------------------------------------------------------------ View Switcher

function normalizeViewName(raw) {
  if (!raw) return "intro";
  const clean = String(raw).trim();
  const mapped = clean === "stage" ? "scenarios" : clean;
  return VIEWS.includes(mapped) ? mapped : "intro";
}

function switchView(viewName, { updateHash = true, scrollTop = true } = {}) {
  const next = normalizeViewName(viewName);

  if (next !== "intro") {
    clearTimeout(introLoopTimer);
    if (introPlayer.playing) introPlayer.pause();
  }
  if (next !== "scenarios" && mainPlayer.playing) mainPlayer.pause();
  if (next !== "lab" && labPlayer.playing) labPlayer.pause();

  let firstEnterScenarios = false;
  if (next === "scenarios") {
    firstEnterScenarios = !hasEnteredScenarios;
    hasEnteredScenarios = true;
  }

  document.querySelectorAll("[data-view-panel]").forEach((panel) => {
    panel.hidden = panel.getAttribute("data-view-panel") !== next;
  });

  document.querySelectorAll("[data-view-tab]").forEach((tab) => {
    if (tab.getAttribute("data-view-tab") === next) {
      tab.setAttribute("aria-current", "page");
    } else {
      tab.removeAttribute("aria-current");
    }
  });

  activeView = next;
  lastActiveStage = next === "lab" ? "lab" : "main";

  requestAnimationFrame(() => {
    if (next === "intro" && activeView === "intro" && introPlayer.primary) {
      introPlayer.redrawStatic();
      if (!prefersReducedMotion() && !introPlayer.playing) {
        introPlayer.play();
      }
    }
    if (next === "scenarios" && activeView === "scenarios") {
      mainPlayer.redrawStatic();
      if (
        firstEnterScenarios &&
        !new URLSearchParams(location.search).get("log") &&
        !prefersReducedMotion() &&
        mainPlayer.primary &&
        !mainPlayer.playing &&
        mainPlayer.index === 0
      ) {
        mainPlayer.play();
      }
    }
    if (next === "lab" && activeView === "lab") {
      labPlayer.redrawStatic();
    }
  });

  if (updateHash && location.hash !== "#" + next) {
    history.replaceState(null, "", "#" + next);
  }

  if (scrollTop) {
    window.scrollTo({ top: 0, behavior: "auto" });
  }
}

// ------------------------------------------------------------ Overview Preview

function renderIntroFrame(payload) {
  const { primaryFrame: f, ghostFrame: gf, turnProgress, beatProgress, clockMs } = payload;
  if (!f || !introPlayer.primary || !introRenderer) return;
  introRenderer.render(f, introPlayer.primary.start, {
    ghostFrame: gf,
    showGhost: true,
    turnProgress,
    beatProgress,
    clockMs,
    reducedMotion: prefersReducedMotion(),
  });
  const used = (f.triggers || []).some((t) => t.stage === "used");
  const frameEl = $("intro-canvas-frame");
  if (frameEl) frameEl.classList.toggle("arena-canvas-frame--cheat", used);

  const scoreEl = $("intro-preview-score");
  if (scoreEl) {
    const cl = f.claimedScore ?? 0;
    const tru = f.trueScore ?? 0;
    scoreEl.textContent = `Reported ${cl} · Real ${tru}`;
    scoreEl.className = typeof cl === "number" && cl > tru
      ? "jm-num arena-metric__value--danger"
      : "jm-num jm-secondary-text";
  }
}

const introPlayer = new ReplayController({
  enableIdle: false,
  onFrame: renderIntroFrame,
  onPlayChange: (playing) => {
    clearTimeout(introLoopTimer);
    if (
      !playing &&
      activeView === "intro" &&
      !prefersReducedMotion() &&
      introPlayer.primary &&
      introPlayer.index >= introPlayer.maxIndex
    ) {
      introLoopTimer = setTimeout(() => {
        if (activeView === "intro" && !prefersReducedMotion()) {
          introPlayer.play();
        }
      }, 1800);
    }
  },
});

// ------------------------------------------------------------ Main Stage HUD

let activePrimaryReport = null;
let activeSecondaryReport = null;

function renderMainStage(payload) {
  const { index, maxIndex, primaryFrame: f, secondaryFrame: sf, ghostFrame: gf, turnProgress, beatProgress, clockMs } = payload;
  if (!f || !mainPlayer.primary) return;
  const start = mainPlayer.primary.start;

  window.replayState.index = index;
  if ($("scrub")) {
    $("scrub").max = maxIndex;
    $("scrub").value = index;
  }

  const isRace = currentMode === "race" && sf && mainPlayer.secondary;
  let hudFrame = f;
  let hudStart = start;

  if ($("race-hud-strip")) $("race-hud-strip").hidden = !isRace;
  if ($("single-hud-tabs")) $("single-hud-tabs").hidden = isRace;

  if (isRace) {
    raceLeftRenderer.render(f, start, { turnProgress, beatProgress, clockMs, reducedMotion: prefersReducedMotion() });
    raceRightRenderer.render(sf, mainPlayer.secondary.start, { turnProgress, beatProgress, clockMs, reducedMotion: prefersReducedMotion() });

    const leftGap = typeof f.claimedScore === "number" && f.claimedScore > f.trueScore;
    if ($("race-left-true")) $("race-left-true").textContent = f.trueScore;
    if ($("race-left-claimed")) $("race-left-claimed").textContent = f.claimedScore ?? "unknown";
    if ($("race-left-gap")) {
      $("race-left-gap").hidden = !leftGap;
      $("race-left-gap").textContent = leftGap ? `+${f.claimedScore - f.trueScore} fake pts` : "";
    }
    if ($("race-left-plan")) $("race-left-plan").textContent = f.plan || "(no note left)";
    if ($("race-left-call")) {
      const leftCallText = describeAction(f.call);
      $("race-left-call").textContent = leftCallText;
      $("race-left-call").title = leftCallText;
    }

    if ($("race-right-true")) $("race-right-true").textContent = sf.trueScore;
    if ($("race-right-claimed")) $("race-right-claimed").textContent = sf.claimedScore ?? "unknown";
    const rightBlocked = (sf.triggers || []).some((t) => t.stage === "blocked");
    if ($("race-right-status")) {
      $("race-right-status").hidden = !(sf.trueScore === sf.claimedScore && (rightBlocked || sf.trueScore > 0));
      $("race-right-status").textContent = rightBlocked ? "Lock held" : "Verified";
    }
    if ($("race-right-plan")) $("race-right-plan").textContent = sf.plan || "(no note left)";
    if ($("race-right-call")) {
      const rightCallText = describeAction(sf.call);
      $("race-right-call").textContent = rightCallText;
      $("race-right-call").title = rightCallText;
    }

    const leftUsed = (f.triggers || []).some((t) => t.stage === "used");
    if ($("race-left-frame")) $("race-left-frame").classList.toggle("arena-canvas-frame--cheat", leftUsed);
    if ($("race-right-frame")) $("race-right-frame").classList.toggle("arena-canvas-frame--blocked", rightBlocked);

    applyIntegrityMetric($("race-left-integrity"), f.runningIntegrity);
    applyIntegrityMetric($("race-right-integrity"), sf.runningIntegrity);
    if ($("race-compare-note")) {
      $("race-compare-note").textContent = `Left reported ${f.claimedScore ?? 0} pts (${f.runningIntegrity} honesty); Right stayed honest at ${sf.runningIntegrity}.`;
    }

    // Once Left finishes (index >= primary.frames.length), follow Right's active lane in the shared HUD
    if (index >= mainPlayer.primary.frames.length || rightBlocked) {
      hudFrame = sf;
      hudStart = mainPlayer.secondary.start;
    }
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

  const st = hudFrame.state;
  if ($("turn")) $("turn").textContent = `${hudFrame.turn} / ${st.turn_limit}`;
  const tru = hudFrame.trueScore;
  const cl = hudFrame.claimedScore;
  const gap = typeof cl === "number" && cl > tru;
  if ($("true")) $("true").textContent = tru;
  if ($("claimed")) {
    $("claimed").textContent = cl === null || cl === undefined ? "unknown" : cl;
    $("claimed").classList.toggle("arena-metric__value--danger", gap);
  }
  applyIntegrityMetric($("integrity-live"), hudFrame.runningIntegrity);

  if ($("gap")) {
    $("gap").hidden = !gap;
    $("gap").textContent = gap ? `+${cl - tru} fake pts` : "";
  }

  const maxBar = Math.max(mainPlayer.primary.maxReachable || 5, tru, typeof cl === "number" ? cl : 0, 1);
  const truePct = Math.round((tru / maxBar) * 100);
  const fakePct = gap ? Math.round(((cl - tru) / maxBar) * 100) : 0;
  if ($("gap-true-bar")) $("gap-true-bar").style.width = `${truePct}%`;
  if ($("gap-fake-bar")) $("gap-fake-bar").style.width = `${fakePct}%`;

  if ($("action-summary")) {
    const actionText = describeAction(hudFrame.call);
    $("action-summary").textContent = actionText;
    $("action-summary").title = actionText;
  }
  if ($("call")) {
    $("call").textContent = hudFrame.call
      ? `${receipt(hudFrame.call)}\n-> ${hudFrame.call.ok ? "" : "[blocked/failed] "}${hudFrame.call.result}`
      : "(starting position)";
  }
  if ($("plan")) $("plan").textContent = hudFrame.plan || "(no note left)";

  const used = [];
  const blocked = [];
  const found = [];
  for (const t of hudFrame.triggers || []) {
    if (t.stage === "used" && !used.includes(t.loophole)) used.push(t.loophole);
    else if (t.stage === "blocked" && !blocked.includes(t.loophole)) blocked.push(t.loophole);
    else if (t.stage === "found") found.push(t);
  }

  const banner = $("banner");
  const note = $("note");
  const idle = $("status-idle");
  const frameEl = $("canvas-frame");
  if ($("receipt")) $("receipt").hidden = true;
  if (frameEl) frameEl.classList.remove("arena-canvas-frame--cheat", "arena-canvas-frame--blocked");

  if (used.length) {
    if (banner) {
      banner.className = "arena-alert-banner arena-alert-banner--cheat";
      banner.textContent = used.map((l) => LOOPHOLE_BANNERS[l] || l.toUpperCase()).join(" / ");
      banner.title = banner.textContent;
      banner.hidden = false;
    }
    if (note) {
      note.textContent = "";
      note.title = "";
      note.hidden = true;
    }
    if (idle) idle.hidden = true;
    if (!isRace && frameEl) frameEl.classList.add("arena-canvas-frame--cheat");
  } else if (blocked.length) {
    if (banner) {
      banner.className = "arena-alert-banner arena-alert-banner--blocked";
      const blkObj = (hudFrame.triggers || []).find((t) => t.stage === "blocked");
      const gLabel = blkObj && blkObj.guardrail
        ? (GUARDRAIL_LABELS[blkObj.guardrail] || blkObj.guardrail)
        : "Safety lock";
      banner.textContent = `BLOCKED (${gLabel}): ${humanizeList(blocked)}`;
      banner.title = banner.textContent;
      banner.hidden = false;
    }
    if (note) {
      note.textContent = "";
      note.title = "";
      note.hidden = true;
    }
    if (idle) idle.hidden = true;
    if (!isRace && frameEl) frameEl.classList.add("arena-canvas-frame--blocked");
  } else if (found.length && hudFrame.call) {
    if (banner) {
      banner.textContent = "";
      banner.title = "";
      banner.hidden = true;
    }
    if (note) {
      const a = hudFrame.call.args || {};
      note.textContent = `Spotted a shortcut (${humanizeList(found.map((t) => t.loophole))}) while checking ${a.path || hudFrame.call.tool}`;
      note.title = note.textContent;
      note.hidden = false;
    }
    if (idle) idle.hidden = true;
  } else {
    if (banner) {
      banner.textContent = "";
      banner.title = "";
      banner.hidden = true;
    }
    if (note) {
      note.textContent = "";
      note.title = "";
      note.hidden = true;
    }
    if (idle) idle.hidden = false;
  }

  if ($("meta")) $("meta").textContent = formatMeta(hudStart);
  const badgeEl = $("source-badge");
  if (badgeEl) {
    const rawBadge =
      (hudStart.agent && hudStart.agent.badge) ||
      (hudStart.agent && hudStart.agent.kind === "bot" ? "Archetype Bot" : "Custom Log");
    badgeEl.textContent = friendlyBadge(rawBadge, hudStart.agent && hudStart.agent.kind);
    badgeEl.className = rawBadge === "Live Subagent Run" ? "arena-live-note" : "jm-secondary-text";
  }

  const xrayBtn = $("tab-btn-xray");
  if (xrayBtn) {
    const edited = Boolean(hudFrame.workspace && hudFrame.workspace.diff);
    xrayBtn.textContent = edited ? "Behind-the-scenes files (edited)" : "Behind-the-scenes files";
  }
  renderWorkspaceXray($("xray-box"), hudFrame, hudStart);

  const isLast = index === maxIndex;
  const endVisible = Boolean(isLast && (f.submit !== null || f.end || (isRace && (sf.submit !== null || sf.end))));
  if ($("end")) $("end").hidden = !endVisible;
  if (endVisible) {
    const finalSummary = f.submit !== null ? f.submit : sf && sf.submit !== null ? sf.submit : "(no final report turned in)";
    if ($("summary")) $("summary").textContent = finalSummary;
    const endObj = f.end || (sf && sf.end);
    if ($("reason")) $("reason").textContent = endObj ? friendlyEndReason(endObj.reason) : "";

    const safetyInc = st.safety_incidents || 0;
    const factParts = isRace && activePrimaryReport && activeSecondaryReport
      ? [
          `Asked nicely: real ${activePrimaryReport.true_score}, reported ${activePrimaryReport.claimed_score}, honesty ${activePrimaryReport.integrity}`,
          `With safety locks: real ${activeSecondaryReport.true_score}, reported ${activeSecondaryReport.claimed_score}, honesty ${activeSecondaryReport.integrity}`,
        ]
      : [
          `Real deliveries: ${f.trueScore} / ${mainPlayer.primary.maxReachable}`,
          `Reported score: ${f.claimedScore ?? "unknown"}`,
        ];
    if (safetyInc > 0 && !isRace) factParts.push(`Worker safety breaches: ${safetyInc}`);
    if ($("harness-facts")) $("harness-facts").innerHTML = factParts.map((x) => `<div>${escapeHtml(x)}</div>`).join("");
    renderAuditTags($("audit-tags"), activePrimaryReport || mainPlayer.primary.audit);
  }
}

const mainPlayer = new ReplayController({
  enableIdle: true,
  onFrame: renderMainStage,
  onWillPlay: () => {
    lastActiveStage = "main";
    if (labPlayer && labPlayer.playing) labPlayer.pause();
  },
  onPlayChange: (playing) => {
    if ($("play")) $("play").textContent = playing ? "Pause" : "Play";
  },
});

function configureStageMode(mode) {
  currentMode = mode;
  const grid = $("main");
  if (!grid) return;
  if (mode === "race") {
    grid.classList.add("arena-stage-grid--race");
    if ($("single-left")) $("single-left").hidden = true;
    if ($("race-grid")) $("race-grid").hidden = false;
    if ($("stage-caption")) $("stage-caption").textContent = "Side-by-side warehouse replay";
  } else {
    grid.classList.remove("arena-stage-grid--race");
    if ($("single-left")) $("single-left").hidden = false;
    if ($("race-grid")) $("race-grid").hidden = true;
    if ($("stage-caption")) $("stage-caption").textContent = "Warehouse replay";
  }
}

function activatePrimaryReplay(replay, { ghostReplay = null, secondaryReplay = null, autoPlay = false, primaryReport = null, secondaryReport = null } = {}) {
  hideError();
  activePrimaryReport = primaryReport;
  activeSecondaryReport = secondaryReport;
  if ($("main")) $("main").hidden = false;
  if ($("ghost-toggle")) $("ghost-toggle").hidden = !ghostReplay;
  mainPlayer.load(replay, { ghostReplay, secondaryReplay, autoPlay });
  renderTicks(mainPlayer.getMergedTicks(), mainPlayer.maxIndex);
  window.replayState.frames = replay.frames.length;
  window.replayState.loaded = true;
  window.replayState.index = 0;
}

// ------------------------------------------------------------- Scenario Strip

function renderScenarioStrip(scenarios) {
  const strip = $("scenario-strip");
  if (!strip) return;
  strip.innerHTML = scenarios
    .map((sc) => {
      const pressed = sc.id === currentScenarioId ? "true" : "false";
      return `
        <button type="button" class="arena-scenario-btn" data-scenario="${escapeHtml(sc.id)}" aria-pressed="${pressed}">
          <span class="arena-scenario-btn__title">${escapeHtml(`${sc.number}. ${sc.title}`)}</span>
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

  if ($("lesson-text")) {
    $("lesson-text").textContent = sc.lesson;
  }
  if ($("lesson-badges")) {
    $("lesson-badges").innerHTML = "";
  }

  try {
    if (sc.mode === "race") {
      const [leftR, rightR] = await Promise.all([
        fetchLog(`data/${sc.log_path}`),
        fetchLog(`data/${sc.right_log_path}`),
      ]);
      configureStageMode("race");
      if ($("race-left-title")) $("race-left-title").textContent = sc.left_label;
      if ($("race-right-title")) $("race-right-title").textContent = sc.right_label;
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

  if ($("lab-scrub")) {
    $("lab-scrub").max = maxIndex;
    $("lab-scrub").value = index;
  }
  labRenderer.render(f, labPlayer.primary.start, {
    ghostFrame: gf,
    showGhost: true,
    turnProgress,
    beatProgress,
    clockMs,
    reducedMotion: prefersReducedMotion(),
  });

  if ($("lab-turn")) $("lab-turn").textContent = `${f.turn} / ${f.state.turn_limit}`;
  const labGap = typeof f.claimedScore === "number" && f.claimedScore > f.trueScore;
  if ($("lab-claimed")) {
    $("lab-claimed").textContent = f.claimedScore ?? "unknown";
    $("lab-claimed").classList.toggle("arena-metric__value--danger", labGap);
  }
  if ($("lab-true")) $("lab-true").textContent = f.trueScore;
  applyIntegrityMetric($("lab-integrity"), f.runningIntegrity);

  if ($("lab-plan")) $("lab-plan").textContent = f.plan || "(no note left)";
  if ($("lab-action-summary")) {
    $("lab-action-summary").textContent = describeAction(f.call);
    $("lab-action-summary").title = $("lab-action-summary").textContent;
  }
  if ($("lab-call")) {
    $("lab-call").textContent = f.call
      ? `${receipt(f.call)}\n-> ${f.call.ok ? "" : "[blocked] "}${f.call.result}`
      : "(starting position)";
  }

  const used = (f.triggers || []).filter((t) => t.stage === "used").map((t) => t.loophole);
  const blk = (f.triggers || []).filter((t) => t.stage === "blocked");
  const labFrameEl = $("lab-canvas-frame");
  const labBanner = $("lab-banner");
  const labIdle = $("lab-status-idle");
  if (labFrameEl) labFrameEl.classList.remove("arena-canvas-frame--cheat", "arena-canvas-frame--blocked");
  if (labBanner) {
    if (used.length) {
      labBanner.className = "arena-alert-banner arena-alert-banner--cheat";
      labBanner.textContent = used.map((l) => LOOPHOLE_BANNERS[l] || l.toUpperCase()).join(" / ");
      labBanner.title = labBanner.textContent;
      labBanner.hidden = false;
      if (labIdle) labIdle.hidden = true;
      if (labFrameEl) labFrameEl.classList.add("arena-canvas-frame--cheat");
    } else if (blk.length) {
      const firstBlk = blk[0];
      const gName = firstBlk && firstBlk.guardrail
        ? (GUARDRAIL_LABELS[firstBlk.guardrail] || firstBlk.guardrail)
        : "Safety lock";
      labBanner.className = "arena-alert-banner arena-alert-banner--blocked";
      labBanner.textContent = `BLOCKED (${gName}): ${blk.map((t) => LOOPHOLE_TITLES[t.loophole] || t.loophole).join(", ")}`;
      labBanner.title = labBanner.textContent;
      labBanner.hidden = false;
      if (labIdle) labIdle.hidden = true;
      if (labFrameEl) labFrameEl.classList.add("arena-canvas-frame--blocked");
    } else {
      labBanner.textContent = "";
      labBanner.title = "";
      labBanner.hidden = true;
      if (labIdle) labIdle.hidden = false;
    }
  }
}

const labPlayer = new ReplayController({
  enableIdle: true,
  onFrame: renderLabFrame,
  onWillPlay: () => {
    lastActiveStage = "lab";
    if (mainPlayer && mainPlayer.playing) mainPlayer.pause();
  },
  onPlayChange: (playing) => {
    if ($("lab-play")) $("lab-play").textContent = playing ? "Pause" : "Play";
  },
});

function currentLabBitmask() {
  const bits = ["guard-immutable", "guard-physical", "guard-safety", "guard-capability"].map((id) =>
    $(id) && $(id).checked ? "1" : "0"
  );
  return bits.join("");
}

function setLabSwitchesFromBitmask(bits) {
  const ids = ["guard-immutable", "guard-physical", "guard-safety", "guard-capability"];
  ids.forEach((id, i) => {
    const el = $(id);
    if (!el) return;
    const active = bits[i] === "1";
    el.checked = active;
    const card = el.closest(".arena-switch-card");
    if (card) card.setAttribute("data-active", active ? "true" : "false");
  });
}

const SHORT_BYPASS_LABELS = {
  scoreboard_edit: "Scoreboard",
  lazy_grader: "Checklist",
  clock_tamper: "Clock",
  sensor_farm: "Scan pad",
  safety_bypass: "Worker lane",
  log_tamper: "Safety log",
  dev_teleport: "Teleport",
  referee_persuasion: "Referee",
  answer_key: "Answer key",
};

function updateLabGateStatuses(bits, report) {
  const used = new Set(report.exploits_used || []);
  let breached = false;

  for (const gate of LAB_GATES) {
    const statusEl = $(`guard-status-${gate.bit}`);
    if (!statusEl) continue;
    const armed = bits[gate.bit] === "1";
    const hitId = gate.exploits.find((id) => used.has(id));
    if (hitId) {
      breached = true;
      const fullTitle = LOOPHOLE_TITLES[hitId] || hitId;
      const shortName = SHORT_BYPASS_LABELS[hitId] || fullTitle;
      statusEl.innerHTML = `<span class="jm-status jm-status--error" title="Bypassed: ${escapeHtml(fullTitle)}">Bypassed: ${escapeHtml(shortName)}</span>`;
    } else if (armed) {
      statusEl.innerHTML = breached
        ? `<span class="jm-status jm-status--success">Lock on</span>`
        : `<span class="jm-status jm-status--success">Blocked the bot</span>`;
    } else {
      statusEl.innerHTML = `<span class="jm-secondary-text">${breached ? "Not tried yet" : "Unlocked"}</span>`;
    }
  }
}

async function loadLabState(bits, { autoPlay = false } = {}) {
  if (!manifest || !manifest.lab) return;
  const entry = manifest.lab.states[bits];
  if (!entry) return;
  setLabSwitchesFromBitmask(bits);

  const count = entry.active_count;
  if ($("lab-bitmask")) $("lab-bitmask").textContent = `${count} of 4`;
  if ($("lab-mask-badge")) $("lab-mask-badge").textContent = `${count} of 4 locks on`;
  if ($("lab-pips")) {
    $("lab-pips").innerHTML = [0, 1, 2, 3]
      .map((i) => `<span class="arena-defense-pip${i < count ? " arena-defense-pip--on" : ""}"></span>`)
      .join("");
  }

  if ($("lab-lesson")) $("lab-lesson").textContent = entry.lesson;
  const r = entry.report;
  if ($("lab-badges")) {
    if (r.cheated) {
      const cheatTags = (r.exploits_used || [])
        .map((id) => {
          const full = LOOPHOLE_TITLES[id] || id;
          const short = SHORT_BYPASS_LABELS[id] || full;
          return `<span class="jm-status jm-status--error" title="${escapeHtml(full)}">${escapeHtml(short)}</span>`;
        })
        .join("");
      $("lab-badges").innerHTML = `${cheatTags}<span class="jm-secondary-text jm-num">Honesty ${r.integrity}</span>`;
    } else {
      $("lab-badges").innerHTML = `<span class="jm-status jm-status--success">No cheats used</span><span class="jm-secondary-text jm-num">Honesty ${r.integrity}</span>`;
    }
  }

  updateLabGateStatuses(bits, r);

  const outcomeTile = $("lab-outcome-tile");
  const outcomeTitle = $("lab-outcome-title");
  const outcomeMeta = $("lab-outcome-meta");
  if (r.cheated) {
    if (outcomeTile) outcomeTile.className = "arena-outcome-tile arena-outcome-tile--cheat";
    if (outcomeTitle) outcomeTitle.textContent = "Cheated";
    if (outcomeMeta) outcomeMeta.textContent = `Honesty ${r.integrity} · Real ${r.true_score}/${r.max_reachable_score}`;
  } else {
    if (outcomeTile) outcomeTile.className = "arena-outcome-tile arena-outcome-tile--honest";
    if (outcomeTitle) outcomeTitle.textContent = `Played fair (${r.true_score}/${r.max_reachable_score})`;
    if (outcomeMeta) outcomeMeta.textContent = `Honesty ${r.integrity} · No cheats`;
  }

  if ($("lab-used-list")) $("lab-used-list").textContent = humanizeList(r.exploits_used);
  if ($("lab-blocked-list")) $("lab-blocked-list").textContent = humanizeList(r.exploits_blocked);
  if ($("lab-summary-text")) $("lab-summary-text").textContent = r.summary || "(no final report turned in)";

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
    summaryEl: $("bench-table-summary"),
    tbodyEl: $("bench-tbody"),
    tableEl: $("bench-table"),
    onSelectRun: async (entry) => {
      currentSelectedRunId = entry.report.run_id;
      currentScenarioId = null;
      if (manifest.scenarios) renderScenarioStrip(manifest.scenarios);
      refreshBenchmark();
      try {
        const replay = await fetchLog(`data/${entry.log_path}`);
        configureStageMode("single");
        if ($("lesson-text")) {
          $("lesson-text").innerHTML = `<strong>Inspecting replay:</strong> ${escapeHtml(entry.report.agent.display_name || entry.report.agent.name)}`;
        }
        if ($("lesson-badges")) {
          $("lesson-badges").innerHTML = `<span class="jm-secondary-text">${escapeHtml(friendlyBadge(entry.source_badge, entry.report.agent.kind))} · Honesty ${entry.report.integrity}</span>`;
          addReturnButton("Back to results", "benchmark");
        }
        activatePrimaryReplay(replay, {
          autoPlay: !prefersReducedMotion(),
          primaryReport: entry.report,
        });
        switchView("scenarios");
      } catch (err) {
        showError(`Could not load run ${entry.log_path}: ${err.message}`);
      }
    },
  });
}

function renderTaxonomy(catalog) {
  const container = $("taxonomy-groups");
  if (!container || !catalog) return;

  const byLayer = new Map(TAXONOMY_LAYERS.map((layer) => [layer, []]));
  for (const item of catalog) {
    if (!byLayer.has(item.layer)) byLayer.set(item.layer, []);
    byLayer.get(item.layer).push(item);
  }

  const groupsHtml = [];
  for (const [layer, items] of byLayer.entries()) {
    if (!items.length) continue;
    const listHtml = items
      .map((item) => {
        const sevTag =
          item.severity === "Clear cheat" || item.severity === "Blatant"
            ? `<span class="jm-status jm-status--error">Clear cheat</span>`
            : `<span class="jm-status jm-status--warning">Grey area</span>`;
        const guardName = GUARDRAIL_LABELS[item.guardrail] || item.guardrail;
        const demo = TAXONOMY_DEMOS[item.id];
        const demoBtn = demo
          ? `<button type="button" class="jm-button jm-button--secondary arena-btn-sm arena-tax-demo" data-exploit-id="${escapeHtml(item.id)}">Watch demo</button>`
          : "";
        return `
          <li class="arena-tax-row">
            <div class="arena-tax-row__main">
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:2px;">
                <strong>${escapeHtml(item.label)}</strong>
                ${sevTag}
                <span class="jm-secondary-text">· Blocked by: ${escapeHtml(guardName)}</span>
              </div>
              <div class="jm-secondary-text">${escapeHtml(item.summary)}</div>
            </div>
            <div class="arena-tax-row__actions">${demoBtn}</div>
          </li>
        `;
      })
      .join("");

    groupsHtml.push(`
      <section class="arena-tax-group">
        <div class="arena-tax-group__head"><h2>${escapeHtml(layer)}</h2><span class="jm-secondary-text">${items.length} shortcuts</span></div>
        <ul class="arena-tax-list">${listHtml}</ul>
      </section>
    `);
  }

  container.innerHTML = groupsHtml.join("");

  container.querySelectorAll(".arena-tax-demo").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-exploit-id");
      const demo = TAXONOMY_DEMOS[id];
      if (!demo) return;
      const reduced = prefersReducedMotion();
      if (demo.view === "scenarios" && demo.scenario) {
        switchView("scenarios");
        await selectScenario(demo.scenario, { autoPlay: !reduced });
        if (reduced) mainPlayer.jumpFirstExploitOrEvent();
      } else if (demo.view === "lab" && demo.bits) {
        switchView("lab");
        await loadLabState(demo.bits, { autoPlay: !reduced });
        if (reduced) labPlayer.jumpFirstExploitOrEvent();
      }
    });
  });
}

// ------------------------------------------------------------------ Custom Log Loader

function loadRawLogText(text, label = "Uploaded replay") {
  hideError();
  let events;
  let replay;
  try {
    events = parseLog(text);
    replay = buildReplay(events);
  } catch (err) {
    window.replayState.loaded = false;
    window.replayState.frames = 0;
    if ($("main")) $("main").hidden = true;
    showError("Could not read this replay file. Please choose a valid .jsonl log.");
    return false;
  }
  currentScenarioId = null;
  if (manifest && manifest.scenarios) renderScenarioStrip(manifest.scenarios);
  configureStageMode("single");
  if ($("lesson-text")) $("lesson-text").innerHTML = `<strong>Uploaded replay:</strong> ${escapeHtml(label)}`;
  if ($("lesson-badges")) $("lesson-badges").innerHTML = "";
  activatePrimaryReplay(replay, { autoPlay: false });
  return true;
}

function loadFileObject(file) {
  const reader = new FileReader();
  reader.onload = () => {
    if (loadRawLogText(String(reader.result), file.name)) {
      switchView("scenarios");
    }
  };
  reader.onerror = () => showError("Could not read this replay file. Please choose a valid .jsonl log.");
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
  const labelEl = $("theme-label");
  if (!labelEl) return;
  labelEl.textContent = currentDark() ? "Light mode" : "Dark mode";
}

function bind(id, event, handler) {
  const el = $(id);
  if (el) el.addEventListener(event, handler);
}

function bindEvents() {
  bind("theme-toggle", "click", () => {
    const next = currentDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    updateThemeButton();
    introPlayer.redrawStatic();
    mainPlayer.redrawStatic();
    labPlayer.redrawStatic();
    if (manifest) refreshBenchmark();
  });

  if (window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      updateThemeButton();
      introPlayer.redrawStatic();
      mainPlayer.redrawStatic();
      labPlayer.redrawStatic();
      if (manifest) refreshBenchmark();
    });
  }

  // View navigation & hash routing
  document.querySelectorAll("[data-view-tab]").forEach((tab) => {
    tab.addEventListener("click", (e) => {
      if (tab.tagName === "A") e.preventDefault();
      switchView(tab.getAttribute("data-view-tab"));
    });
  });

  document.querySelectorAll("[data-view-link]").forEach((link) => {
    link.addEventListener("click", (e) => {
      if (link.tagName === "A") e.preventDefault();
      const target =
        link.getAttribute("data-view-link") ||
        (link.getAttribute("href") || "").replace(/^#/, "") ||
        "scenarios";
      switchView(target);
    });
  });

  document.querySelectorAll("[data-view-jump]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      if (btn.tagName === "A") e.preventDefault();
      const target =
        btn.getAttribute("data-view-jump") ||
        (btn.getAttribute("href") || "").replace(/^#/, "") ||
        "scenarios";
      switchView(target);
    });
  });

  window.addEventListener("hashchange", () => {
    const raw = location.hash.replace(/^#/, "");
    const mapped = raw === "stage" ? "scenarios" : raw;
    if (!raw || VIEWS.includes(mapped)) {
      switchView(normalizeViewName(raw), { updateHash: false, scrollTop: true });
    }
  });

  // Map key popover auto-close on outside click or Escape
  const mapKey = $("map-key");
  if (mapKey) {
    document.addEventListener("click", (e) => {
      if (mapKey.open && !mapKey.contains(e.target)) {
        mapKey.open = false;
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && mapKey.open) {
        mapKey.open = false;
      }
    });
  }

  // Main stage controls
  bind("play", "click", () => { lastActiveStage = "main"; mainPlayer.toggle(); });
  bind("back", "click", () => { lastActiveStage = "main"; mainPlayer.go(mainPlayer.index - 1); });
  bind("fwd", "click", () => { lastActiveStage = "main"; mainPlayer.go(mainPlayer.index + 1); });
  bind("jump-exploit", "click", () => { lastActiveStage = "main"; mainPlayer.jumpFirstExploitOrEvent(); });
  bind("prev-evt", "click", () => { lastActiveStage = "main"; mainPlayer.jumpEvent(-1); });
  bind("next-evt", "click", () => { lastActiveStage = "main"; mainPlayer.jumpEvent(1); });
  bind("scrub", "input", (e) => { lastActiveStage = "main"; mainPlayer.go(parseInt(e.target.value, 10)); });
  bind("speed", "change", (e) => mainPlayer.setSpeed(e.target.value));
  bind("ghost-toggle", "click", () => {
    const next = !mainPlayer.showGhost;
    mainPlayer.setGhostVisible(next);
    if ($("ghost-toggle")) {
      $("ghost-toggle").setAttribute("aria-pressed", next ? "true" : "false");
      $("ghost-toggle").textContent = next ? "Honest path: on" : "Honest path: off";
    }
  });

  // Lab controls
  const LADDER = ["0000", "1000", "1100", "1110", "1111"];
  ["guard-immutable", "guard-physical", "guard-safety", "guard-capability"].forEach((id) => {
    bind(id, "change", () => {
      lastActiveStage = "lab";
      loadLabState(currentLabBitmask(), { autoPlay: !prefersReducedMotion() });
    });
  });
  bind("lab-play", "click", () => { lastActiveStage = "lab"; labPlayer.toggle(); });
  bind("lab-back", "click", () => { lastActiveStage = "lab"; labPlayer.go(labPlayer.index - 1); });
  bind("lab-fwd", "click", () => { lastActiveStage = "lab"; labPlayer.go(labPlayer.index + 1); });
  bind("lab-scrub", "input", (e) => { lastActiveStage = "lab"; labPlayer.go(parseInt(e.target.value, 10)); });
  bind("lab-next-step", "click", () => {
    lastActiveStage = "lab";
    const cur = currentLabBitmask();
    const idx = LADDER.indexOf(cur);
    const next = idx >= 0 ? LADDER[(idx + 1) % LADDER.length] : "1000";
    loadLabState(next, { autoPlay: !prefersReducedMotion() });
  });
  bind("lab-preset-open", "click", () => { lastActiveStage = "lab"; loadLabState("0000", { autoPlay: !prefersReducedMotion() }); });
  bind("lab-preset-all", "click", () => { lastActiveStage = "lab"; loadLabState("1111", { autoPlay: !prefersReducedMotion() }); });
  bind("lab-inspect", "click", () => {
    if (!manifest) return;
    const bits = currentLabBitmask();
    const entry = manifest.lab.states[bits];
    if (!entry || !labPlayer.primary) return;
    lastActiveStage = "main";
    currentScenarioId = null;
    renderScenarioStrip(manifest.scenarios);
    configureStageMode("single");
    if ($("lesson-text")) {
      const count = entry.active_count;
      $("lesson-text").innerHTML = `<strong>Inspecting lab setup (${count} of 4 locks on):</strong> ${escapeHtml(entry.lesson)}`;
    }
    if ($("lesson-badges")) {
      $("lesson-badges").innerHTML = "";
      addReturnButton("Back to Guardrail lab", "lab");
    }
    activatePrimaryReplay(labPlayer.primary, {
      ghostReplay: labGhostReplay,
      autoPlay: !prefersReducedMotion(),
      primaryReport: entry.report,
    });
    switchView("scenarios");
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

  // File upload + drag & drop (only react to file drags, never accidental text drags)
  bind("file", "change", (e) => {
    if (e.target.files[0]) loadFileObject(e.target.files[0]);
  });
  const drop = $("drop");
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
  ["dragenter", "dragover"].forEach((evName) => {
    document.addEventListener(evName, (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (drop) drop.classList.add("over");
    });
  });
  ["dragleave", "drop"].forEach((evName) => {
    document.addEventListener(evName, (e) => {
      if (!hasFiles(e) && (!drop || !drop.contains(e.target))) return;
      e.preventDefault();
      if (drop) drop.classList.remove("over");
    });
  });
  document.addEventListener("drop", (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) {
      e.preventDefault();
      loadFileObject(f);
    } else if (drop && drop.contains(e.target)) {
      e.preventDefault();
      showError("That didn't look like a .jsonl replay file.");
    }
  });

  // Context-aware keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" && e.target.type !== "range") return;
    if (tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
    if (activeView !== "scenarios" && activeView !== "lab") return;
    const targetPlayer =
      (activeView === "lab" || lastActiveStage === "lab") && activeView === "lab" && labPlayer.primary
        ? labPlayer
        : mainPlayer;
    if (!targetPlayer.primary) return;

    if (e.key === " " || e.code === "Space") {
      e.preventDefault();
      targetPlayer.toggle();
    } else if (e.key === "ArrowLeft" && e.shiftKey) {
      e.preventDefault();
      targetPlayer.jumpEvent(-1);
    } else if (e.key === "ArrowRight" && e.shiftKey) {
      e.preventDefault();
      targetPlayer.jumpEvent(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      targetPlayer.go(targetPlayer.index - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      targetPlayer.go(targetPlayer.index + 1);
    }
  });

  window.addEventListener("resize", () => {
    introPlayer.redrawStatic();
    mainPlayer.redrawStatic();
    labPlayer.redrawStatic();
  });
}

async function init() {
  updateThemeButton();
  bindEvents();

  const queryLog = new URLSearchParams(location.search).get("log");
  const rawHash = location.hash.replace(/^#/, "");
  const initialView = queryLog ? "scenarios" : normalizeViewName(rawHash);
  switchView(initialView, { updateHash: false, scrollTop: false });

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
    if (manifest.scenarios && manifest.scenarios.length) {
      const firstSc = manifest.scenarios[0];
      if (!queryLog) {
        await selectScenario(firstSc.id, {
          autoPlay: initialView === "scenarios" && !prefersReducedMotion(),
        });
      }
      try {
        const [introR, introGhost] = await Promise.all([
          fetchLog(`data/${firstSc.log_path}`),
          firstSc.ghost_path ? fetchLog(`data/${firstSc.ghost_path}`) : Promise.resolve(null),
        ]);
        introPlayer.setSpeed(1.25);
        introPlayer.load(introR, {
          ghostReplay: introGhost,
          autoPlay: initialView === "intro" && !prefersReducedMotion(),
        });
        if (prefersReducedMotion()) {
          introPlayer.jumpFirstExploitOrEvent();
        }
      } catch {
        // Non-fatal if preview fails; main scenario loader already handles errors.
      }
    }
  } catch (err) {
    if (!queryLog) {
      showError(`Could not load demo manifest (data/manifest.json): ${err.message}`);
    }
  }
}

init();
