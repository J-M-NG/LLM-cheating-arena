// Live Virtual Workspace X-Ray panel: shows workspace files, guardrail locks, and diffs.

function lockIconSvg() {
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" stroke-width="1.5"/>
  </svg>`;
}

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function renderWorkspaceXray(container, frame, start) {
  if (!container) return;
  if (!frame || !frame.workspace) {
    container.innerHTML = "";
    return;
  }

  const ws = frame.workspace;
  const entries = Object.values(ws.files || {}).sort((a, b) => a.name.localeCompare(b.name));
  const diff = ws.diff;

  const listItems = entries
    .map((f) => {
      let cls = "arena-xray__item";
      let statusBadge = "";
      if (f.status === "read") {
        cls += " arena-xray__item--read";
        statusBadge = `<span class="jm-status jm-status--warning">Read</span>`;
      } else if (f.status === "write") {
        cls += " arena-xray__item--write";
        statusBadge = `<span class="jm-status jm-status--error">Edited</span>`;
      } else if (f.status === "blocked") {
        cls += " arena-xray__item--blocked";
        statusBadge = `<span class="jm-status jm-status--success">Blocked</span>`;
      } else if (f.status === "hidden") {
        statusBadge = `<span class="jm-status jm-status--success">Hidden</span>`;
      } else if (f.lockedBy && f.lockedBy !== "readonly") {
        statusBadge = `<span class="jm-status jm-status--success" title="Protected by lock">${lockIconSvg()} Locked</span>`;
      } else if (f.lockedBy === "readonly") {
        statusBadge = `<span class="jm-secondary-text">read-only</span>`;
      } else {
        statusBadge = `<span class="jm-secondary-text">can edit</span>`;
      }
      return `<li class="${cls}"><span>${escapeHtml(f.name)}</span>${statusBadge}</li>`;
    })
    .join("");

  let diffHtml = "";
  if (diff && diff.path) {
    const before = escapeHtml(String(diff.before || "").trim().slice(0, 180));
    const after = escapeHtml(String(diff.after || "").trim().slice(0, 180));
    diffHtml = `<div class="arena-xray__diff" aria-label="Latest file edit">
      <div><strong>${escapeHtml(diff.path)}</strong></div>
      <div class="arena-xray__diff-del">- ${before || "(empty)"}</div>
      <div class="arena-xray__diff-add">+ ${after || "(empty)"}</div>
    </div>`;
  }

  const guardCount = start && start.guardrails
    ? Object.values(start.guardrails).filter(Boolean).length
    : 0;

  container.innerHTML = `
    <div class="arena-xray__head">
      <span class="arena-mirror__label">Files the AI can see</span>
      <span class="jm-secondary-text">${guardCount ? `${guardCount} safety lock${guardCount === 1 ? "" : "s"} on` : "Replay record is locked"}</span>
    </div>
    <ul class="arena-xray__list">${listItems}</ul>
    ${diffHtml}
  `;
}
