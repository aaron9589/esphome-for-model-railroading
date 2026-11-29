// Try it on the track plan's drawing (work item TP 8): the path a train runs
// from a signal along the routes its turnouts are set for, and what each
// block looks like (a route set, track taken), from a Try it session. The
// page itself is driven in Chromium by test/browser/plan-try.mjs.
import assert from "node:assert/strict";
import { loadModules, test } from "./harness.js";
import { planBoard, readPlanCase } from "./plan-cases.js";
import { LOGIC_UI_FILES } from "./logic-page.test.js";

const ctx = loadModules(...LOGIC_UI_FILES);
const { EsphomeMrLogicUiPlanTry: P, EsphomeMrLogicTry: T } = ctx;
const plain = (value) => JSON.parse(JSON.stringify(value));
const board = (name) => planBoard(ctx, readPlanCase(name).module);

test("a train from a signal runs along the routes its turnouts are set for, to an end", () => {
  const config = board("passing-siding");
  assert.deepEqual(plain(P.pathFrom(config, "West Home", { PW: "closed", PE: "closed" })), ["West line", "West points", "Main loop", "East points", "Single", "Far"]);
  assert.deepEqual(plain(P.pathFrom(config, "West Home", { PW: "thrown", PE: "thrown" })), ["West line", "West points", "Siding", "East points", "Single", "Far"]);
  assert.deepEqual(plain(P.pathFrom(config, "East Home", { PE: "thrown", PW: "thrown" })), ["Far", "Single", "East points", "Siding", "West points", "West line"]);
  assert.deepEqual(plain(P.pathFrom(config, "Nowhere", {})), []);
});

test("a meet on the crossing loop: each route green while set, shaded once its train is in it", () => {
  const config = board("passing-siding");
  const session = T.createSession(config);
  session.advance(1000);
  session.setTurnout("PE", "thrown");
  // A train at each end asks (Auto): West Home into the main, East Home into the siding.
  session.setBlock("West line", true);
  session.setBlock("Far", true);
  session.advance(1000);
  let view = session.view();
  let looks = plain(P.overlay(session.board, view));
  assert.equal(looks["Main loop"], "route");
  assert.equal(looks.Siding, "route");
  const shows = (m) => view.masts.find((x) => x.name === m).tag;
  assert.notEqual(shows("West Home"), "stop");
  assert.notEqual(shows("East Home"), "stop");
  // The westbound train enters West points: that piece is taken, the signal goes to Stop.
  session.setBlock("West points", true);
  session.advance(500);
  view = session.view();
  looks = plain(P.overlay(session.board, view));
  assert.equal(looks["West points"], "taken");
  assert.equal(shows("West Home"), "stop");
  assert.ok(view.turnouts.find((t) => t.name === "PW").locked, "PW is locked under its route");
  assert.ok(view.log.length > 0);
});

test("the panel's pieces say what each is now: a switch on or off, an MQTT topic's last message, a lamp, one no rule reads", () => {
  const config = board("passing-siding");
  const E = ctx.EsphomeMrPlanEdit;
  E.addPiece(config, { kind: "switch", name: "Local", at: [8, 3] });
  E.addPiece(config, { kind: "topic", name: "Yard call", at: [9, 3], topic: "trains/track/sensor/IS12", payloadOn: "ACTIVE", payloadOff: "INACTIVE" });
  E.addPiece(config, { kind: "lamp", name: "Lamp", at: [10, 3] });
  E.addPiece(config, { kind: "switch", name: "Spare", at: [11, 3] });
  E.addRule(config, { on: { lamp: "Lamp" }, kind: "lightWhile", when: { all: [{ switch: "Local", is: "on" }, { switch: "Yard call", is: "on" }] } });
  const session = T.createSession(config);
  session.advance(1000);
  const now = (heard) => plain(P.panelOf(config, session.inputs(), session.view().lamps, heard)).map((p) => [p.name, p.words, p.act]);
  assert.deepEqual(now(new Set()), [
    ["Local", "Off", "flip"],
    ["Yard call", "Nothing heard yet: reads off", "flip"],
    ["Lamp", "Off", ""],
    ["Spare", "No rule reads it", ""],
  ]);
  const SEP = "\u0000";
  session.setInput(`switch${SEP}Local`, "on");
  session.setInput(`switch${SEP}Yard call`, "on");
  session.advance(200);
  assert.deepEqual(now(new Set(["Yard call"])).slice(0, 3), [["Local", "On", "flip"], ["Yard call", 'Last said "ACTIVE"', "flip"], ["Lamp", "Lit", ""]]);
  session.setInput(`switch${SEP}Yard call`, "off");
  session.advance(200);
  assert.deepEqual(now(new Set(["Yard call"])).slice(1, 3), [["Yard call", 'Last said "INACTIVE"', "flip"], ["Lamp", "Off", ""]]);
});

if (!process.exitCode) console.log("\nAll plan Try it tests passed.");

// Passing siding with an optical sensor at the break between East points and
// Single (no signal there), on the Sensors page with a pin.
function withBreakSensor() {
  const module = readPlanCase("passing-siding").module;
  module.sensors = [...module.sensors, "East optical"];
  module.plan.breaks.find((b) => b.at[0] === 14 && b.at[1] === 1).sensors = ["East optical"];
  return planBoard(ctx, module);
}

test("a break is drawn as sensed once each of its sensors is on the Sensors page with a pin", () => {
  const U = ctx.EsphomeMrLogicUiPlan;
  const config = withBreakSensor();
  const sensed = (c) => U.layout(c).breaks.filter((b) => b.sensed).map((b) => b.at.join(","));
  assert.deepEqual(plain(sensed(config)), ["14,1"]);
  assert.deepEqual(plain(U.breakSensors(config)), [{ at: [14, 1], sensors: ["East optical"], blocks: ["East points", "Single"], ready: true }]);
  // No pin: ticked, but not set up yet.
  config.blocks.find((b) => b.name === "East optical").gpio = "";
  assert.deepEqual(plain(sensed(config)), []);
  // Not on the Sensors page at all.
  config.blocks = config.blocks.filter((b) => b.name !== "East optical");
  assert.equal(U.breakSensors(config)[0].ready, false);
  assert.deepEqual(plain(sensed(config)), []);
});

test("Run a train holds the tail at a break with a sensor, and clears a block at once without one", () => {
  const config = withBreakSensor();
  const path = P.pathFrom(config, "West Home", { PW: "closed", PE: "closed" });
  const steps = plain(P.trainSteps(config, path)).map((s) => [s.act, s.block || (s.at ? s.at.join(",") : "")]);
  assert.deepEqual(steps, [
    ["in", "West line"],
    ["in", "West points"], ["out", "West line"],
    ["in", "Main loop"], ["out", "West points"],
    ["in", "East points"], ["out", "Main loop"],
    // Over the break: the front reaches its sensor, then the tail is held there.
    ["over", "14,1"], ["in", "Single"], ["out", "East points"], ["past", "14,1"],
    ["in", "Far"], ["out", "Single"],
    ["out", "Far"],
  ]);
  const notes = P.trainSteps(config, path);
  assert.match(notes.find((s) => s.act === "out" && s.block === "East points").note, /stays occupied/);
  assert.match(notes.find((s) => s.act === "out" && s.block === "West line").note, /reads clear now/);
});

test("a break's sensor holds the blocks on both sides; a block without one reads clear with its own sensor", () => {
  const config = withBreakSensor();
  const session = T.createSession(config);
  session.advance(1000);
  const on = (name) => session.setInput(session.find("sensor", name), "occupied");
  const off = (name) => session.setInput(session.find("sensor", name), "clear");
  // A standalone block: its own sensor is all there is.
  on("West points current");
  assert.ok(session.blockOccupied("West points"));
  off("West points current");
  assert.equal(session.blockOccupied("West points"), false);
  // Beside the break: the front over the sensor holds both blocks.
  on("East points current");
  on("East optical");
  assert.ok(session.blockOccupied("Single"));
  assert.deepEqual([...P.heldBlocks(config, session)], ["Single"]);
  // The last powered car leaves East points: still held by the break.
  on("Single current");
  off("East points current");
  assert.ok(session.blockOccupied("East points"));
  assert.deepEqual([...P.heldBlocks(config, session)], ["East points"]);
  // The tail passes the break: clear.
  off("East optical");
  assert.equal(session.blockOccupied("East points"), false);
  assert.deepEqual([...P.heldBlocks(config, session)], []);
});
