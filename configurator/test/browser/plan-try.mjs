// Drives Try it on the Field Logic page's drawing (work item TP 8) in
// Chromium: a meet on the passing siding. A train at each end asks for its
// route; each route shows green, each signal clears, and as the westbound
// train runs into the loop its track is taken behind it and its signal goes
// back to Stop. npm test does not run it. Run it as plan-editor.mjs.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const configuratorDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require(process.env.PLAYWRIGHT || "playwright"));
} catch {
  console.error("Playwright is not installed. In configurator/, run:\n  npm install --no-save playwright && npx playwright install chromium");
  process.exit(1);
}
const module = JSON.parse(fs.readFileSync(path.join(configuratorDir, "test/cases/plan/passing-siding.json"), "utf8")).module;

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
// Try it runs in real time: stop the page's clock and move it on by hand.
await page.clock.install();
await page.goto(`file://${path.join(configuratorDir, "index.html")}`);
await page.evaluate(() => localStorage.clear());
await page.reload();
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };

await page.evaluate((m) => {
  state.blocks = [];
  state.points = [];
  state.signals.masts = [];
  const aspects = ["R292", "R285", "ADV_NORM", "R281", "R282", "R283", "R286"].map((label, i) => ({
    label, states: [`${label}; Lit; Unheld`], startup: i === 0, lamps: [{ color: i ? "green" : "red", mode: "steady" }],
  }));
  addItems({ sensors: m.sensors, turnouts: m.turnouts, masts: m.masts.map((name) => ({ name, lamps: [{ name: "Head", count: 1 }], aspects })) });
  state.logic = { mode: "field", plan: JSON.parse(JSON.stringify(m.plan)) };
  persist();
  render();
}, module);
await page.click('.nav-item[data-view="logic"]');
await page.click("#logic-step-try");
await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
const wait = (ms) => page.clock.runFor(ms);

const grid = () => page.locator("#logic-try-grid");
async function at(x, y) {
  await grid().scrollIntoViewIfNeeded();
  const box = await grid().boundingBox();
  const [vx, vy, vw, vh] = (await grid().getAttribute("viewBox")).split(" ").map(Number);
  return [box.x + ((x * 48 - vx) / vw) * box.width, box.y + ((y * 48 - vy) / vh) * box.height];
}
const click = async (x, y) => page.mouse.click(...await at(x, y));
const count = (cls) => page.locator(`#logic-try-grid .plan-live.is-${cls}`).count();
const lamp = (n) => page.locator("#logic-try-grid .plan-live-lamp").nth(n).getAttribute("fill");

// The east turnout to the siding, then a train at each end.
await click(12, 1);
await click(0.5, 1);
await click(19.5, 1);
await wait(1000);
assert.ok((await count("route")) >= 2, "both routes are set, in green");
assert.ok((await count("train")) >= 2, "two trains");
await shot("try-1-both-routes");
const greens = [];
for (let n = 0; n < 7; n += 1) greens.push(await lamp(n));
assert.ok(greens.filter((c) => c !== "#dc2626").length >= 2, `two signals off Stop: ${greens.join()}`);

// The eastbound train runs into West points, then on into the main loop:
// West points is still taken behind it until it has been clear 3 seconds.
await click(3.5, 1);
await click(0.5, 1);
await click(8.5, 1);
await click(3.5, 1);
await wait(100);
assert.ok((await count("taken")) >= 1, "track taken behind the train");
await shot("try-2-meet");
await wait(10000);
assert.equal(await count("taken"), 0, "freed behind the train");
assert.ok((await page.locator(".plan-log li").count()) > 0, "what happened is listed");

// Pick West Home: its panel says what it shows, and why.
await click(2, 1);
assert.match(await page.locator(".plan-panel").innerText(), /Signal West Home/);

// Time runs on its own; Pause stops it, and Carry on starts it again.
const seconds = async () => Number((await page.locator("#logic-try-time").innerText()).replace(/ s$/, ""));
let before = await seconds();
await wait(2000);
assert.ok(Math.abs((await seconds()) - before - 2) < 0.15, "time runs on its own");
await page.click("#logic-try-pause");
before = await seconds();
await wait(5000);
assert.equal(await seconds(), before, "paused");
await page.click("#logic-try-pause");
await wait(1000);
assert.ok((await seconds()) > before, "carried on");

// Run a train from West Home: a block every few seconds, then gone.
await page.click("button:text('Start again')");
await page.selectOption("#logic-try-from", "West Home");
await page.click("#logic-try-run");
assert.ok((await count("train")) >= 1, "the train is in");
assert.match(await page.locator("#logic-try-run").innerText(), /running/);
await wait(60000);
assert.equal(await count("train"), 0, "the train has run through");
assert.match(await page.locator("#logic-try-run").innerText(), /^Run a train$/);

// An optical sensor at the break between East points and Single: the break
// is violet; a train over it holds both blocks (dashed); a train run over
// it keeps East points occupied until its tail has passed.
await page.evaluate(() => {
  addItems({ sensors: ["East optical"] });
  state.logic.plan.breaks.find((b) => b.at[0] === 14 && b.at[1] === 1).sensors = ["East optical"];
  persist();
  render();
});
await page.click("#logic-step-try");
assert.equal(await page.locator("#logic-try-grid .plan-break.is-sensed").count(), 1, "the break with a sensor is violet");
await page.click("button:text('Start again')");
await click(14, 1);
assert.equal(await page.locator("#logic-try-grid .plan-live-break").count(), 1, "its sensor sees a train");
assert.ok((await count("held")) >= 2, "both blocks held by the break's sensor");
assert.match(await page.locator(".plan-panel").innerText(), /Sees a train: holds East points and Single occupied/);
await click(14, 1);
assert.equal(await count("held"), 0, "clear again");
await page.selectOption("#logic-try-from", "West Home");
await page.click("#logic-try-run");
await wait(27500);
assert.match(await page.locator("#logic-try-note").innerText(), /left East points.*stays occupied/s);
assert.ok((await count("held")) >= 1, "East points held by the break as the tail passes");
await shot("try-3-break-held");
await wait(3000);
assert.match(await page.locator("#logic-try-note").innerText(), /past the break: East points is clear/);
assert.equal(await count("held"), 0);
await wait(60000);
assert.equal(await count("train"), 0, "the train has run through");

await browser.close();
if (errors.length) {
  console.error(`The page logged errors:\n${errors.join("\n")}`);
  process.exit(1);
}
console.log("Try it works on the drawing: a meet on the passing siding, and a sensor at a break.");
