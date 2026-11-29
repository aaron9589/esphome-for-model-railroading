// Drives your own pieces and rules on the Field Logic page (work item TP 7)
// in Chromium: on the passing siding, hands the east turnout to a local panel
// with the example, puts a lamp on the drawing, and writes a rule for it
// with the rule editor. npm test does not run it. Run it as plan-editor.mjs.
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
await page.goto(`file://${path.join(configuratorDir, "index.html")}`);
await page.evaluate(() => localStorage.clear());
await page.reload();
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), fullPage: true }); };

// The passing siding, drawn, with its sensors, turnouts and CATS masts.
await page.evaluate((m) => {
  state.board.wifiSsid = "layout-wifi";
  state.board.wifiPassword = "not-a-real-password";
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
await page.click("#logic-step-behaviour");

const grid = page.locator("#logic-plan-grid");
const panel = page.locator(".plan-panel");
async function at(x, y) {
  await grid.scrollIntoViewIfNeeded();
  const box = await grid.boundingBox();
  const [vx, vy, vw, vh] = (await grid.getAttribute("viewBox")).split(" ").map(Number);
  return [box.x + ((x * 48 - vx) / vw) * box.width, box.y + ((y * 48 - vy) / vh) * box.height];
}
const click = async (x, y) => page.mouse.click(...await at(x, y));
const problems = () => page.evaluate(() => [...EsphomeMr.validateConfig(state).errors]);

// 1. Hand PE to a local panel: the example writes a switch, a lamp and rules.
await click(12, 1);
await page.click("#logic-plan-example-local");
const pieces = await page.evaluate(() => state.logic.plan.pieces.map((p) => [p.kind, p.name]));
assert.deepEqual(pieces, [["switch", "PE local"], ["lamp", "PE lamp"]]);
const kinds = await page.evaluate(() => state.logic.plan.rules.map((r) => r.kind));
assert.ok(kinds.includes("ownButtonsWhile") && kinds.includes("flashWhile") && kinds.includes("stopWhile"), kinds.join());
// A free pin each for the two pieces, as the page offers them; then nothing is wrong.
await page.evaluate(() => {
  for (const name of ["PE local", "PE lamp"]) {
    const used = new Set([...usedPins(), ...EsphomeMrLogicYaml.buttonPins(state).map((b) => b.pin)]);
    const pin = PULLUP_PINS.find((p) => !used.has(p) && !STRAPPING_PINS.has(p));
    state.logic.plan.pieces.find((x) => x.name === name).pin = pin;
  }
  persist();
  render();
});
// (The case's own signal buttons share pins with masts this test made; only
// what the example added is checked.)
assert.deepEqual((await problems()).filter((e) => /PE local|PE lamp|Rule \d/.test(e)), []);
await click(12, 1);
assert.ok((await page.locator(".plan-reads").count()) >= 3, "dotted lines from PE to what its rules read");
await shot("rules-1-local-panel");

// A rule on West Home says what it does on each of its routes: never held
// back into the main loop, never clears into the siding.
await click(2, 1);
await page.selectOption("#logic-plan-rule-kind", "stopUnless");
await page.selectOption("#logic-plan-cond-0", "turnout|PW");
await page.selectOption("#logic-plan-cond-0-is", "closed");
await page.click("#logic-plan-save-rule");
const routeLines = await panel.locator(".plan-routes li").allInnerTexts();
assert.deepEqual(routeLines.slice(-2), ["To Main loop: this rule never holds it back, since this route needs PW closed.", "To Siding: never clears, since this route needs PW thrown."]);
assert.equal(await panel.locator(".plan-routes li.is-always").count() >= 1, true);
await shot("rules-1b-routes");
// Take it off again: the rest of the check does not expect it.
await panel.locator(".plan-rule", { hasText: "Keep at Stop unless: PW is closed." }).getByRole("button", { name: "Remove" }).click();

// 2. Put a lamp on the drawing, and light it with the rule editor while Far is occupied.
await click(16, 4);
await page.selectOption("#logic-plan-new-piece-kind", "lamp");
await page.fill("#logic-plan-new-piece-name", "Far lamp");
await page.click("#logic-plan-new-piece-make");
assert.match(await panel.innerText(), /Lamp: Far lamp/);
// The form reads top to bottom as one sentence: the rule, how its
// conditions join, the conditions; and says what it means as it stands.
assert.equal(await page.inputValue("#logic-plan-rule-join"), "all");
await page.selectOption("#logic-plan-cond-0", "block|Far");
assert.equal(await page.locator("#logic-plan-rule-means").innerText(), "Far lamp is lit while that is true.");
await page.click("#logic-plan-add-condition");
await page.selectOption("#logic-plan-cond-1", "block|Single");
assert.equal(await page.locator("#logic-plan-rule-means").innerText(), "Far lamp is lit only while both are true at once.");
await page.selectOption("#logic-plan-rule-join", "any");
assert.equal(await page.locator("#logic-plan-rule-means").innerText(), "Far lamp is lit while any one of them is true.");
await page.locator(".plan-maker button", { hasText: "Remove this condition" }).last().click();
await page.selectOption("#logic-plan-rule-join", "all");
await page.click("#logic-plan-save-rule");
assert.match(await panel.innerText(), /Light while: Far is occupied\./);
assert.match(await panel.innerText(), /Far lamp is lit while that is true\./);
await shot("rules-2-lamp");
const yaml = await page.evaluate(() => EsphomeMr.generateYaml(state));
assert.ok(yaml.includes("panel_locked: pe_panel_locked") && yaml.includes("Far lamp rule 1"), "the board has the panel lock and the lamp's rule");

// 3. Put an MQTT topic on the drawing, give it a JMRI sensor's topic, and
// flash the lamp while it last said ACTIVE.
await click(16, 6);
await page.selectOption("#logic-plan-new-piece-kind", "topic");
assert.ok(!(await page.locator("#logic-plan-new-piece-pin").isVisible()), "no pin to pick for an MQTT topic");
await page.fill("#logic-plan-new-piece-name", "Yard call");
await page.click("#logic-plan-new-piece-make");
assert.match(await panel.innerText(), /MQTT topic: Yard call/);
assert.equal(await page.locator("#logic-plan-piece-pin").count(), 0, "an MQTT topic has no pin");
assert.ok((await problems()).some((e) => /"Yard call" has no topic/.test(e)), "no topic yet is a problem");
await page.fill("#logic-plan-piece-topic", "trains/track/sensor/IS12");
await page.locator("#logic-plan-piece-topic").dispatchEvent("change");
assert.deepEqual((await problems()).filter((e) => /Yard call/.test(e)), []);
await click(16, 4);
await page.selectOption(".plan-maker select >> nth=0", "flashWhile");
await page.selectOption("#logic-plan-cond-0", "topic|Yard call");
assert.match(await page.locator("#logic-plan-cond-0-is").innerText(), /last said "ACTIVE"[^]*last said "INACTIVE"/);
await page.click("#logic-plan-save-rule");
assert.match(await panel.innerText(), /Flash while: Yard call last said "ACTIVE"\./);
const topicYaml = await page.evaluate(() => EsphomeMr.generateYaml(state));
assert.ok(topicYaml.includes("id: yard_call_switch_topic") && topicYaml.includes("sensor: yard_call_switch"), "the board hears the topic and hands it to the component");
await shot("rules-3-topic");

// Edit the lamp's first rule: Light while Far is occupied becomes Light
// while Far is clear. The form shows it as written, and Save changes it in place.
const ruleIndex = await page.evaluate(() => state.logic.plan.rules.findIndex((r) => r.on.lamp === "Far lamp" && r.kind === "lightWhile"));
await page.click(`#logic-plan-edit-rule-${ruleIndex}`);
assert.match(await panel.innerText(), /Change this rule/);
assert.equal(await page.inputValue("#logic-plan-cond-0"), "block|Far");
assert.equal(await page.inputValue("#logic-plan-cond-0-is"), "occupied");
await page.selectOption("#logic-plan-cond-0-is", "clear");
await shot("rules-3b-edit");
await page.click("#logic-plan-save-rule");
assert.match(await panel.innerText(), /Light while: Far is clear\./);
assert.doesNotMatch(await panel.innerText(), /Far is occupied/);
assert.deepEqual(await page.evaluate((i) => state.logic.plan.rules[i].when, ruleIndex), { block: "Far", is: "clear" });
// Cancel leaves it as it is.
await page.click(`#logic-plan-edit-rule-${ruleIndex}`);
await page.selectOption("#logic-plan-cond-0-is", "occupied");
await page.click("#logic-plan-cancel-edit");
assert.match(await panel.innerText(), /Add a rule/);
assert.deepEqual(await page.evaluate((i) => state.logic.plan.rules[i].when, ruleIndex), { block: "Far", is: "clear" });

// Two signals at one break (East Home and East Advance): each has a rule
// form of its own, with ids of its own, and using one leaves the other be.
// The break is past the drawing's edge here, so the keyboard reaches it.
await grid.focus();
const goTo = async (x, y) => {
  for (;;) {
    const m = /(-?\d+), (-?\d+)$/.exec((await grid.getAttribute("aria-label")) || "");
    const [cx, cy] = m ? [Number(m[1]), Number(m[2])] : [NaN, NaN];
    if (cx === x && cy === y) break;
    await grid.press(!m || cx < x ? "ArrowRight" : cx > x ? "ArrowLeft" : cy < y ? "ArrowDown" : "ArrowUp");
  }
  await grid.press("Enter");
};
await goTo(18, 1);
assert.equal(await page.locator(".plan-maker").count(), 2);
assert.equal(await page.locator("#logic-plan-cond-0").count(), 1);
await page.selectOption("#logic-plan-cond-0", "block|Far");
await page.selectOption("#logic-plan-2-cond-0", "block|Single");
assert.equal(await page.inputValue("#logic-plan-cond-0"), "block|Far", "East Home's form keeps what was picked in it");
await page.click("#logic-plan-save-rule");
assert.equal(await page.inputValue("#logic-plan-2-cond-0"), "block|Single", "East Advance's form keeps its own");
assert.deepEqual(await page.evaluate(() => state.logic.plan.rules.at(-1)), { on: { mast: "East Home" }, kind: "stopWhile", when: { block: "Far", is: "occupied" } });
await panel.locator(".plan-rule", { hasText: "Keep at Stop while: Far is occupied." }).getByRole("button", { name: "Remove" }).click();

// 4. Try it shows each piece's value, and flips them from the panel's list.
await page.click("#logic-step-try");
const pieceList = page.locator(".plan-pieces");
const rowOf = (name) => pieceList.locator("li", { hasText: name });
assert.match(await rowOf("PE local").innerText(), /PE local Off/);
assert.match(await rowOf("Yard call").innerText(), /Nothing heard yet: reads off/);
// Lit: its edited rule lights it while Far is clear.
assert.match(await rowOf("Far lamp").innerText(), /Far lamp Lit/);
await rowOf("Yard call").getByRole("button", { name: "Flip" }).click();
await page.waitForFunction(() => /Last said "ACTIVE"/.test(document.querySelector(".plan-pieces")?.innerText || ""));
await page.waitForFunction(() => /Far lamp Flashing/.test(document.querySelector(".plan-pieces")?.innerText || ""));
await rowOf("PE local").getByRole("button", { name: "Flip" }).click();
await page.waitForFunction(() => /PE local On/.test(document.querySelector(".plan-pieces")?.innerText || ""));
assert.ok((await page.locator("#logic-try-grid .plan-live-value").allTextContents()).includes("On"), "the value is drawn beside the switch");
await shot("rules-4-try");

// 5. A diamond: Let one line go first, from West signal, writes a rule on
// North signal. Then a linked board's signal in a rule on North signal.
const diamond = JSON.parse(fs.readFileSync(path.join(configuratorDir, "test/cases/plan/diamond.json"), "utf8")).module;
await page.evaluate((m) => {
  state.blocks = [];
  state.points = [];
  state.signals.masts = [];
  const aspects = ["R292", "R285", "ADV_NORM", "R281", "R282", "R283", "R286"].map((label, i) => ({
    label, states: [`${label}; Lit; Unheld`], startup: i === 0, lamps: [{ color: i ? "green" : "red", mode: "steady" }],
  }));
  addItems({ sensors: m.sensors, turnouts: m.turnouts || [], masts: m.masts.map((name) => ({ name, lamps: [{ name: "Head", count: 1 }], aspects })) });
  state.logic = { mode: "field", plan: JSON.parse(JSON.stringify(m.plan)) };
  // A linked board, as its file would give it: a block and a signal.
  state.logic.remoteBoards = [{
    name: "south-a3f9qp", share: true, blocks: [{ name: "Up current", topic: "trains/track/sensor/Up current" }], points: [],
    signals: { masts: [{ name: "Home", topic: "trains/track/signalmast/Home", aspects: ["R292", "R281"], tags: { R292: "stop", R281: "clear" }, diverging: [] }] },
    logic: { blocks: [{ name: "Up", topic: "trains/track/sensor/Up" }], resources: [], masts: [] },
  }];
  persist();
  render();
}, diamond);
await page.click('.nav-item[data-view="logic"]');
await page.click("#logic-step-behaviour");
await click(2, 3);
await page.click("#logic-plan-example-first-0");
assert.deepEqual(await page.evaluate(() => state.logic.plan.rules), [{ on: { mast: "North signal" }, kind: "stopWhile", when: { block: "West", is: "occupied" } }]);
await click(4, 1);
assert.match(await panel.innerText(), /Rules on North signal\s+Keep at Stop while: West is occupied\./);
// The linked board's items are offered, grouped by board.
const offered = await page.locator("#logic-plan-cond-0 option").allInnerTexts();
for (const label of ["Blocks on south-a3f9qp: Up", "Sensors on south-a3f9qp: Up current", "Signals on south-a3f9qp: Home"]) assert.ok(offered.includes(label), label);
await page.selectOption("#logic-plan-cond-0", { label: "Signals on south-a3f9qp: Home" });
assert.match(await page.locator("#logic-plan-rule-means").innerText(), /While a linked board can't be heard/);
await page.click("#logic-plan-save-rule");
assert.match(await panel.innerText(), /Keep at Stop while: Home on south-a3f9qp is at Stop\./);
assert.deepEqual(await page.evaluate(() => state.logic.plan.rules[1].when), { board: "south-a3f9qp", mast: "Home", is: "stop" });
await shot("rules-5-diamond");

await browser.close();
if (errors.length) {
  console.error(`The page logged errors:\n${errors.join("\n")}`);
  process.exit(1);
}
console.log("Your own pieces and rules work in the browser: a local panel, a lamp and an MQTT topic on the passing siding, and a diamond with a linked board.");
