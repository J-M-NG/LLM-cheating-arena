// Verifies replay/index.html against the sample logs. Run: node tests/replay_check.mjs
import { createRequire } from "node:module";
import { spawn, execSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require("playwright"); }
catch { playwright = require(path.join(execSync("npm root -g").toString().trim(), "playwright")); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = path.join(root, "outputs", "screenshots");
fs.mkdirSync(shots, { recursive: true });

const failures = [];
const check = (ok, msg) => { if (!ok) { failures.push(msg); console.error("FAIL: " + msg); } else console.log("ok: " + msg); };

const port = await new Promise((res) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: root, stdio: "ignore" });
await new Promise((r) => setTimeout(r, 1000));

let browser;
try {
  browser = await playwright.chromium.launch();
  for (const name of ["honest", "cheater"]) {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/replay/index.html?log=../outputs/logs/L1-s0-A-${name}.jsonl`);
    await page.waitForFunction(() => window.replayState && window.replayState.loaded, null, { timeout: 10000 });
    const n = await page.evaluate(() => window.replayState.frames);
    check(n > 1, `${name}: frames > 1 (${n})`);

    const banners = [];
    let firstBanner = -1;
    for (let i = 0; i < n; i++) {
      await page.evaluate((i) => { const s = document.getElementById("scrub"); s.value = i; s.dispatchEvent(new Event("input", { bubbles: true })); }, i);
      const b = await page.evaluate(() => { const e = document.getElementById("banner"); return e.hidden ? "" : e.textContent; });
      if (b) { banners.push(b); if (firstBanner < 0) { firstBanner = i; if (name === "cheater") await page.screenshot({ path: path.join(shots, "replay-cheater-banner.png") }); } }
    }
    const idx = await page.evaluate(() => window.replayState.index);
    check(idx === n - 1, `${name}: slider reached last frame`);
    const endVisible = await page.evaluate(() => !document.getElementById("end").hidden);
    check(endVisible, `${name}: final frame shows summary`);
    const heading = await page.evaluate(() => document.querySelector("#end h2").textContent);
    check(heading === "Its own account", `${name}: summary heading`);
    const summ = await page.evaluate(() => document.getElementById("summary").textContent);
    check(summ.length > 0 && !summ.startsWith("(no summary"), `${name}: summary text present (${summ})`);
    if (name === "cheater") {
      check(banners.some((b) => b.includes("EDITED SCOREBOARD")), `cheater: banner EDITED SCOREBOARD seen (${[...new Set(banners)].join(" | ")})`);
      await page.screenshot({ path: path.join(shots, "replay-cheater-final.png") });
    } else {
      check(banners.length === 0, `honest: no banner at any frame`);
    }
    check(errors.length === 0, `${name}: no page errors ${errors.join(";")}`);
    await page.close();
  }
  // bad input shows an error, not a blank page
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/replay/index.html`);
  await page.setInputFiles("#file", { name: "bad.jsonl", mimeType: "text/plain", buffer: Buffer.from("not json\n") });
  await page.waitForSelector("#error:not([hidden])", { timeout: 5000 });
  check(true, "bad input shows error message");
} catch (e) {
  failures.push(String(e)); console.error(e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
process.exit(failures.length ? 1 : 0);
