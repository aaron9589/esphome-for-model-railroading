// Your own pieces and rules on the track plan (work item TP 7): the builder
// turns each rule into a group of its own, a rule reads as one sentence and
// knows what it reads, the examples write ordinary pieces and rules, and the
// local panel example works in the engine. The rule words themselves are
// hand-worked engine cases (rules-local-panel, rules-button-within, and the
// plan case gauntlet-button).
import assert from "node:assert/strict";
import { loadModules, test } from "./harness.js";
import { planBoard, readPlanCase } from "./plan-cases.js";
import { LOGIC_UI_FILES } from "./logic-page.test.js";

const ctx = loadModules(...LOGIC_UI_FILES);
const { EsphomeMrPlanBuilder: B, EsphomeMrLogicUiOwn: O, EsphomeMrPlanEdit: E, EsphomeMrLogicYaml: L, EsphomeMrLogic: Engine } = ctx;
const plain = (value) => JSON.parse(JSON.stringify(value));
const board = (name) => planBoard(ctx, readPlanCase(name).module);
const errors = (config) => plain(B.problems(config)).filter((p) => p.level === "error");

test("each rule is a group of its own, after the drawing's, that can only hold its signal back", () => {
  const config = board("gauntlet");
  E.addPiece(config, { kind: "button", name: "Go", at: [1, 1], pin: "GPIO4" });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "stopUnless", when: { button: "Go", is: "pressed", within: "30s" } });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "approachWhile", when: { block: "Right", is: "occupied" } });
  assert.deepEqual(errors(config), []);
  const built = plain(B.build(config));
  const names = built.layers.map((l) => l.name);
  assert.deepEqual(names.slice(-2), ["Left Bridge rule 1", "Left Bridge rule 2"]);
  assert.ok(names.indexOf("Left Bridge moves") < names.indexOf("Left Bridge rule 1"));
  // Unless: the best aspect while it holds, so the drawing decides; Stop
  // otherwise, and held (rule 40) while it does not, so a route set is dropped.
  const go = { button: "Go", is: "pressed", within: "30s" };
  assert.deepEqual(built.layers.at(-2).rules, [
    { trigger: { while: go }, checks: [], then: { mast: "Left Bridge", aspect: "R281" } },
    { trigger: { while: { not: go } }, checks: [], then: { hold: "Left Bridge" } },
  ]);
  // No better than Approach: the best aspect while it does not hold, Approach while it does.
  assert.deepEqual(built.layers.at(-1).rules.map((r) => r.then.aspect), ["R281", "R285"]);
  assert.deepEqual(built.buttons.map((b) => b.name).at(-1), "Go");
});

test("a rule that keeps a controlled signal at Stop keeps its route from being set: nothing is taken until the rule allows it", () => {
  const config = board("gauntlet");
  E.addPiece(config, { kind: "switch", name: "Hold", at: [1, 1], pin: "GPIO4" });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "stopWhile", when: { switch: "Hold", is: "on" } });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "approachWhile", when: { block: "Right", is: "occupied" } });
  assert.deepEqual(errors(config), []);
  // Each of its routes checks the Stop rule; No better than Approach still lets it clear.
  const moves = plain(B.build(config)).layers.find((l) => l.name === "Left Bridge moves");
  for (const r of moves.rules) assert.deepEqual(r.checks.at(-1), { not: { switch: "Hold", is: "on" } });
  assert.ok(moves.rules.every((r) => !JSON.stringify(r.checks).includes("Right\",\"is\":\"occupied")));
  // In Auto: a train arrives while the switch holds the signal. Nothing is taken.
  const engine = Engine.createEngine(plain(L.logicTable(config)), { logic: "on", broker: "connected" });
  const scan = (n = 1) => { for (let i = 0; i < n; i += 1) engine.scan(); };
  const taken = () => Object.entries(engine.state().resources).filter(([, v]) => v !== "IDLE").map(([k]) => k);
  scan();
  engine.event({ switch: "Hold", is: "on" });
  engine.event({ sensor: "Left current", is: "occupied" });
  scan(50);
  assert.equal(engine.state().masts["Left Bridge"], "R292");
  assert.deepEqual(taken(), []);
  // The switch lets go: the request, still waiting, sets the route then.
  engine.event({ switch: "Hold", is: "off" });
  scan(2);
  assert.notEqual(engine.state().masts["Left Bridge"], "R292");
  assert.ok(taken().length > 0, "the route is set once the rule allows it");
});

test("turnout and lamp rules: a field lock, a lock only its own buttons get past, a lamp lit or flashing", () => {
  const config = board("passing-siding");
  E.addPiece(config, { kind: "switch", name: "Local", at: [8, 3], pin: "GPIO13" });
  E.addPiece(config, { kind: "lamp", name: "Local lamp", at: [9, 3], pin: "GPIO15" });
  E.addRule(config, { on: { turnout: "PE" }, kind: "lockWhile", when: { switch: "Local", is: "off" } });
  E.addRule(config, { on: { turnout: "PW" }, kind: "ownButtonsWhile", when: { switch: "Local", is: "on" } });
  E.addRule(config, { on: { lamp: "Local lamp" }, kind: "flashWhile", when: { switch: "Local", is: "on" } });
  assert.deepEqual(errors(config), []);
  const built = plain(B.build(config));
  assert.deepEqual(built.switches, [{ name: "Local", pin: "GPIO13" }]);
  assert.deepEqual(built.lamps, [{ name: "Local lamp", pin: "GPIO15" }]);
  const rule = (name) => built.layers.find((l) => l.name === name).rules[0].then;
  assert.deepEqual(rule("PE rule 1"), { lock: ["PE"] });
  assert.deepEqual(rule("PW rule 1"), { lock: [{ turnout: "PW", own: true }] });
  assert.deepEqual(rule("Local lamp rule 1"), { lamp: "Local lamp", light: "flash" });
  // On the board: PW gets the panel lock, PE only the field lock.
  assert.ok(L.panelTurnoutNames(config).has("PW"));
  assert.ok(!L.panelTurnoutNames(config).has("PE"));
});

test("a crossover's command is refused while either half is panel-locked, so JMRI never moves the locked half (F1 review)", () => {
  const config = board("scissors");
  E.addPiece(config, { kind: "switch", name: "Local", at: [0, 0], pin: "GPIO13" });
  E.addRule(config, { on: { turnout: "P2" }, kind: "ownButtonsWhile", when: { switch: "Local", is: "on" } });
  assert.deepEqual(errors(config), []);
  assert.deepEqual(plain(L.pairedTurnout(config, "P3")), { name: "P2", same: true });
  const yaml = ctx.EsphomeMr.generateYaml(config);
  // P3's throw script moves P2 too, so a command for P3 checks P2's panel lock.
  const handler = (id) => yaml.slice(yaml.indexOf(`    id: ${id}\n    topic:`), yaml.indexOf("  - platform:", yaml.indexOf(`    id: ${id}\n    topic:`)));
  for (const id of ["p3", "p2"]) {
    const guards = handler(id).match(/lambda: 'return !.*'/g);
    assert.equal(guards.length, 2, id);
    for (const g of guards) assert.ok(g.includes("id(p2_panel_locked)"), `${id}: ${g}`);
  }
  // The other crossover is not touched.
  assert.ok(!handler("p1").includes("panel_locked"));
  assert.ok(!handler("p4").includes("panel_locked"));
});

test("a rule on nothing, the wrong rule for its thing, or a rule with nothing to read, is a problem in Behaviour and rules", () => {
  const config = board("gauntlet");
  E.addRule(config, { on: { mast: "Nowhere" }, kind: "stopWhile", when: { block: "Left", is: "occupied" } });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "lockWhile", when: { block: "Left", is: "occupied" } });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "stopWhile" });
  const found = errors(config);
  assert.deepEqual(found.map((p) => p.text), [B.TEXT.ruleOn(1), B.TEXT.ruleKind(2, "Left Bridge"), B.TEXT.ruleWhen(3)]);
  assert.ok(found.every((p) => p.step === "behaviour"));
});

test("a rule reads as one sentence, and knows what it reads", () => {
  const rule = { on: { turnout: "PW" }, kind: "ownButtonsWhile", when: { all: [{ switch: "Local", is: "on" }, { mast: "West Home", is: "stop", for: "30s" }] } };
  assert.equal(O.sentence(rule), "Only its own buttons move it while: Local is on and West Home has shown Stop for 30 seconds.");
  assert.deepEqual(plain(O.readsOf(rule)), [{ kind: "switch", name: "Local" }, { kind: "mast", name: "West Home" }]);
  assert.equal(O.sentence({ kind: "stopUnless", when: { button: "Go", is: "pressed", within: "30s" } }), "Keep at Stop unless: Go was pressed in the last 30 seconds.");
  // The editor reads each condition back, and joins them again.
  const { join, parts } = O.partsOf(rule.when);
  assert.equal(join, "all");
  assert.deepEqual(plain(parts.map(O.readCondition)), [{ kind: "switch", name: "Local", id: "on", seconds: 30 }, { kind: "mast", name: "West Home", id: "stopFor", seconds: 30 }]);
  assert.deepEqual(plain(O.joinParts(join, parts)), rule.when);
  for (const [kind, choices] of Object.entries(O.CHOICES)) {
    for (const c of choices) assert.equal(O.readCondition(c.make("X", 12)).id, c.id, `${kind} ${c.id}`);
  }
});

test("a rule loads into the editor's form as it was written, and one the form can't show is not offered", () => {
  const pieces = [{ kind: "topic", name: "Yard call", payloadOn: "ACTIVE", payloadOff: "INACTIVE" }];
  const rule = { on: { mast: "West Home" }, kind: "stopUnless", when: { any: [{ switch: "Yard call", is: "on" }, { block: "Far", is: "occupied", for: "12s" }, { not: { mast: "East Home", is: "stop" } }] } };
  const draft = plain(O.draftOf(rule, pieces));
  assert.deepEqual(draft, { kind: "stopUnless", join: "any", parts: [
    { kind: "topic", name: "Yard call", choice: "on", seconds: 30 },
    { kind: "block", name: "Far", choice: "occupiedFor", seconds: 12 },
    { kind: "mast", name: "East Home", choice: "notStop", seconds: 30 },
  ] });
  // Saved again from the form, it is the same rule.
  const made = draft.parts.map((p) => O.CHOICES[p.kind].find((c) => c.id === p.choice).make(p.name, p.seconds));
  assert.deepEqual(plain(O.joinParts(draft.join, made)), rule.when);
  // One condition, and a nested and/or the form can't show.
  assert.equal(O.draftOf({ kind: "stopWhile", when: { button: "Go", is: "pressed", within: "5s" } }).parts[0].seconds, 5);
  assert.equal(O.draftOf({ kind: "stopWhile", when: { all: [{ any: [{ block: "A", is: "occupied" }] }] } }), null);
  assert.equal(O.draftOf({ kind: "stopWhile" }), null);
});

test("a rule says what it means in plain words: who does what, when, and for a signal what it does to its routes", () => {
  const on = { mast: "Signal 1" };
  const a = { switch: "Switch 1", is: "off" };
  const b = { block: "Crossing", is: "occupied" };
  const c = { turnout: "Turnout 2", is: "thrown" };
  // The rule that confused: all three at once, so it never holds while a route could be set.
  assert.equal(O.meaning({ on, kind: "stopWhile", when: { all: [a, b, c] } }),
    "Signal 1 is held at Stop only while all three are true at once. While it is held, the board doesn't set or lock a route for it, and drops one already set.");
  assert.equal(O.meaning({ on, kind: "stopWhile", when: { any: [a, b] } }),
    "Signal 1 is held at Stop while any one of them is true. While it is held, the board doesn't set or lock a route for it, and drops one already set.");
  assert.equal(O.meaning({ on, kind: "stopUnless", when: a }),
    "Signal 1 can clear only while that is true. Until then, the board doesn't set or lock a route for it, and drops one already set.");
  assert.equal(O.meaning({ on, kind: "stopUnless", when: { all: [a, c] } }),
    "Signal 1 can clear only while both are true at once. Until then, the board doesn't set or lock a route for it, and drops one already set.");
  assert.equal(O.meaning({ on, kind: "approachWhile", when: b }),
    "Signal 1 shows no better than Approach while that is true. Its route is still set, since it can still clear to Approach.");
  // Turnouts and lamps: no word about routes.
  assert.equal(O.meaning({ on: { turnout: "PE" }, kind: "ownButtonsWhile", when: a }), "PE listens to its own buttons alone while that is true.");
  assert.equal(O.meaning({ on: { lamp: "Lamp" }, kind: "flashWhile", when: { all: [a, c] } }), "Lamp flashes only while both are true at once.");
  assert.equal(O.meaning({ on, kind: "stopWhile" }), "");
});

test("a signal's rule says what it does on each of its routes: never clears, never holds it back, or what it still depends on", () => {
  const config = board("passing-siding");
  const routes = plain(B.look(config).routes);
  // West Home: into the main loop with PW closed, or the siding with PW thrown.
  assert.deepEqual(routes["West Home"], [
    { to: "Main loop", turnouts: [{ turnout: "PW", position: "closed" }], clear: ["West points", "Main loop"] },
    { to: "Siding", turnouts: [{ turnout: "PW", position: "thrown" }], clear: ["West points", "Siding"] },
  ]);
  const effects = (kind, when) => plain(O.routeEffects({ on: { mast: "West Home" }, kind, when }, routes["West Home"])).map((e) => [e.effect, e.text]);
  const local = { switch: "Local", is: "on" };
  // Unless the switch is on and PW closed: the siding can never be used.
  assert.deepEqual(effects("stopUnless", { all: [local, { turnout: "PW", is: "closed" }] }), [
    ["depends", "To Main loop: clears only when Local is on."],
    ["always", "To Siding: never clears, since this route needs PW thrown."],
  ]);
  // While all of: the switch on, and the block the route needs clear occupied: never applies.
  assert.deepEqual(effects("stopWhile", { all: [local, { block: "Siding", is: "occupied" }] }), [
    ["depends", "To Main loop: held at Stop while Local is on and Siding is occupied."],
    ["never", "To Siding: this rule never holds it back, since this route needs Siding clear."],
  ]);
  // Any of: PW thrown holds it on the siding route whatever the switch says.
  assert.deepEqual(effects("stopWhile", { any: [local, { turnout: "PW", is: "thrown" }] }), [
    ["depends", "To Main loop: held at Stop while Local is on."],
    ["always", "To Siding: never clears, since this route needs PW thrown."],
  ]);
  // Approach; a block the route does not need, and clear for a time, still depend.
  assert.deepEqual(effects("approachWhile", { block: "Single", is: "occupied" })[0], ["depends", "To Main loop: no better than Approach while Single is occupied."]);
  assert.equal(effects("stopWhile", { block: "Siding", is: "clear", for: "5s" })[1][0], "depends");
  assert.deepEqual(effects("approachWhile", { turnout: "PW", is: "thrown" })[1], ["always", "To Siding: never better than Approach, since this route needs PW thrown."]);
  // Turnout and lamp rules have no routes to speak of.
  assert.deepEqual(plain(O.routeEffects({ on: { turnout: "PW" }, kind: "lockWhile", when: local }, routes["West Home"])), []);
});

test("renaming a piece renames it in every rule; taking a lamp off takes its rules with it", () => {
  const config = board("gauntlet");
  E.addPiece(config, { kind: "switch", name: "Local", at: [1, 1] });
  E.addPiece(config, { kind: "lamp", name: "Lamp", at: [2, 1] });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "stopWhile", when: { switch: "Local", is: "on" } });
  E.addRule(config, { on: { lamp: "Lamp" }, kind: "lightWhile", when: { switch: "Local", is: "on" } });
  E.setPiece(config, "Local", { name: "Yard switch" });
  assert.deepEqual(plain(config.logic.plan.rules.map((r) => r.when.switch)), ["Yard switch", "Yard switch"]);
  E.removePiece(config, "Lamp");
  assert.equal(config.logic.plan.rules.length, 1);
  // A plan with only pieces and rules is kept when its track is erased.
  const bare = board("gauntlet");
  E.addPiece(bare, { kind: "button", name: "Go", at: [1, 1] });
  for (const [a, b] of bare.logic.plan.track) E.erase(bare, a, b);
  assert.equal(bare.logic.plan.pieces.length, 1);
});

test("the examples write ordinary pieces and rules", () => {
  const config = board("gauntlet");
  const hold = plain(O.exampleHold(config, "Left Bridge", [1, 1]));
  assert.deepEqual(hold, {
    pieces: [{ kind: "button", name: "Left Bridge go", at: [1, 1] }],
    rules: [{ on: { mast: "Left Bridge" }, kind: "stopUnless", when: { button: "Left Bridge go", is: "pressed", within: "30s" } }],
  });
  const first = plain(O.exampleFirst(["West"], ["North signal"]));
  assert.deepEqual(first.rules, [{ on: { mast: "North signal" }, kind: "stopWhile", when: { block: "West", is: "occupied" } }]);
});

test("the local panel example, on the passing siding's east turnout, works on the board", () => {
  const config = board("passing-siding");
  const made = O.exampleLocalPanel(config, "PE", ["Main East", "Siding East", "East Home"], [12, 3]);
  for (const p of made.pieces) E.addPiece(config, { ...p, pin: p.kind === "switch" ? "GPIO13" : "GPIO15" });
  for (const r of made.rules) E.addRule(config, r);
  assert.deepEqual(errors(config), []);
  const table = plain(L.logicTable(config));
  const engine = Engine.createEngine(table, { logic: "on", broker: "connected" });
  const scan = (n = 1) => { for (let i = 0; i < n; i += 1) engine.scan(); };
  scan();
  engine.event({ switch: "PE local", is: "on" });
  scan(2);
  let s = engine.state();
  for (const mast of ["Main East", "Siding East", "East Home"]) assert.equal(s.masts[mast], "R292", mast);
  assert.equal(s.panel.PE, false);
  // Thirty seconds of Stop on all three: PE goes to its own buttons, the lamp lights.
  scan(300);
  s = engine.state();
  assert.equal(s.panel.PE, true);
  assert.equal(s.locks.PE, false);
  assert.equal(s.lamps["PE lamp"], "on");
  // Back to Remote with PE thrown: the lamp flashes until it is closed.
  engine.event({ turnout: "PE", is: "thrown" });
  engine.event({ switch: "PE local", is: "off" });
  scan();
  s = engine.state();
  assert.equal(s.panel.PE, false);
  assert.equal(s.lamps["PE lamp"], "flash");
});

// An MQTT topic piece: a switch to the rules, fed on the board by its topic.
const topicBoard = () => {
  const config = board("gauntlet");
  E.addPiece(config, { kind: "topic", name: "CATS hold", at: [1, 1], topic: "trains/track/sensor/IS12", payloadOn: "ACTIVE", payloadOff: "INACTIVE" });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "stopWhile", when: { switch: "CATS hold", is: "on" } });
  return config;
};

test("an MQTT topic piece is a switch to the rules, and says its message", () => {
  const config = topicBoard();
  assert.deepEqual(errors(config), []);
  const built = plain(B.build(config));
  assert.deepEqual(built.switches, [{ name: "CATS hold", topic: "trains/track/sensor/IS12", payloadOn: "ACTIVE", payloadOff: "INACTIVE" }]);
  const { pieces, rules } = config.logic.plan;
  assert.equal(O.sentence(rules[0], pieces), 'Keep at Stop while: CATS hold last said "ACTIVE".');
  assert.equal(O.sayCondition({ switch: "CATS hold", is: "off" }, pieces), 'CATS hold last said "INACTIVE"');
  assert.equal(O.readCondition(rules[0].when, pieces).kind, "topic");
  assert.deepEqual(plain(O.CHOICES.topic.map((c) => c.make("CATS hold"))), [{ switch: "CATS hold", is: "on" }, { switch: "CATS hold", is: "off" }]);
  // Renamed, its rules follow it.
  E.setPiece(config, "CATS hold", { name: "Hold" });
  assert.equal(config.logic.plan.rules[0].when.switch, "Hold");
});

test("an MQTT topic piece with no topic, a wildcard, the same or a missing message, or MQTT off, is a problem", () => {
  const config = topicBoard();
  const piece = config.logic.plan.pieces[0];
  const texts = () => errors(config).map((p) => p.text);
  piece.topic = "";
  piece.payloadOff = "ACTIVE";
  assert.deepEqual(texts(), [
    '"CATS hold" has no topic to listen to. Type the MQTT topic its messages come on.',
    '"CATS hold" needs an on message and an off message, and they must differ. Type both, such as ACTIVE and INACTIVE.',
  ]);
  piece.topic = "trains/track/sensor/#";
  piece.payloadOff = "INACTIVE";
  assert.match(texts().join(), /\+ or #/);
  piece.topic = "trains/track/sensor/IS12";
  config.board.mqttEnabled = false;
  assert.match(texts().join(), /MQTT is turned off/);
  assert.ok(errors(config).every((p) => p.step === "behaviour"));
});

test("on the board, an MQTT topic piece is a template sensor its topic sets, handed to the component as a switch", () => {
  const config = topicBoard();
  const yaml = ctx.EsphomeMr.generateYaml(config);
  assert.match(yaml, /- platform: template\n    id: cats_hold_switch\n    name: "Cats hold topic"\n    internal: true\n/i);
  assert.match(yaml, /- platform: mqtt_subscribe\n    id: cats_hold_switch_topic\n    internal: true\n    topic: trains\/track\/sensor\/IS12\n    on_value:\n      - lambda: \|-\n          if \(x == "ACTIVE"\) id\(cats_hold_switch\)\.publish_state\(true\);\n          else if \(x == "INACTIVE"\) id\(cats_hold_switch\)\.publish_state\(false\);\n/);
  assert.match(yaml, /  switches:\n    - name: "CATS hold"\n      sensor: cats_hold_switch\n/);
  // Only the template: no pin for it.
  assert.equal(yaml.split("    id: cats_hold_switch\n").length, 2);
  // In the engine it reads as a switch: off until its on message.
  const engine = Engine.createEngine(plain(L.logicTable(config)), { logic: "on", broker: "connected" });
  engine.scan();
  const before = engine.state().masts["Left Bridge"];
  engine.event({ switch: "CATS hold", is: "on" });
  engine.scan();
  assert.equal(engine.state().masts["Left Bridge"], "R292");
  assert.notEqual(before, undefined);
});

// A linked board's items in a rule: the same words with the board's name,
// subscribed on the board, and safe (at Stop) while that board isn't heard.
test("a rule can read a linked board's items, which read safe until that board is heard", () => {
  const M = ctx.EsphomeMr;
  const south = board("gauntlet");
  south.board.name = "south-a3f9qp";
  south.board.nameSuffix = "a3f9qp";
  const config = board("gauntlet");
  config.logic.remoteBoards = [L.linkedBoardFromConfig(M.parseConfigFromYaml(M.generateYaml(south)))];
  const name = (item) => O.remoteName("south-a3f9qp", item);
  // The editor's choices make the engine's own remote conditions.
  const home = O.CHOICES["remote-mast"].find((c) => c.id === "stop").make(name("Right Bridge"));
  assert.deepEqual(plain(home), { board: "south-a3f9qp", mast: "Right Bridge", is: "stop" });
  assert.deepEqual(plain(O.CHOICES["remote-sensor"].find((c) => c.id === "occupied").make(name("Right current"))), { board: "south-a3f9qp", sensor: "Right current", is: "occupied" });
  assert.deepEqual(plain(O.CHOICES["remote-mast"].find((c) => c.id === "notStop").make(name("Right Bridge"))), { not: { board: "south-a3f9qp", mast: "Right Bridge", is: "stop" } });
  E.addRule(config, { on: { mast: "Left Bridge" }, kind: "stopWhile", when: home });
  const rule = config.logic.plan.rules[0];
  assert.equal(O.sentence(rule), "Keep at Stop while: Right Bridge on south-a3f9qp is at Stop.");
  assert.match(O.meaning(rule), /While a linked board can't be heard, its blocks read occupied, its signals at Stop/);
  // Edit loads it back as written.
  assert.deepEqual(plain(O.draftOf(rule)), { kind: "stopWhile", join: "all", parts: [{ kind: "remote-mast", name: name("Right Bridge"), choice: "stop", seconds: 30 }] });
  // On each route: another board's signal is never fixed by a route.
  assert.equal(plain(O.routeEffects(rule, B.look(config).routes["Left Bridge"]))[0].effect, "depends");
  // The board checks it and listens for that signal's State.
  assert.deepEqual([...M.validateConfig(config).errors], []);
  assert.match(M.generateYaml(config), /topic: "trains\/track\/signalmast\/Right Bridge\/State"/);
  // Not heard: at Stop, so a train in Left gets no route. Heard at R281: the route is set.
  const engine = Engine.createEngine(plain(L.logicTable(config)), { logic: "on", broker: "connected", board: config.board.name });
  const scan = (n) => { for (let i = 0; i < n; i += 1) engine.scan(); };
  scan(1);
  engine.event({ sensor: "Left current", is: "occupied" });
  scan(5);
  assert.equal(engine.state().masts["Left Bridge"], "R292");
  assert.deepEqual(Object.values(engine.state().resources).filter((v) => v !== "IDLE"), []);
  engine.event({ board: "south-a3f9qp", online: true });
  engine.event({ board: "south-a3f9qp", mast: "Right Bridge", aspect: "R281" });
  scan(3);
  assert.equal(engine.state().masts["Left Bridge"], "R281");
});

// The example Let one line go first, at a diamond.
test("at a crossing, letting one line go first holds the other line's signals while a train waits on the first", () => {
  const config = board("diamond");
  const crossings = plain(B.look(config).crossings);
  assert.deepEqual(crossings, [{ at: [4, 3], lines: [{ signals: ["West signal"], behind: ["West"] }, { signals: ["North signal"], behind: ["North"] }] }]);
  // West's line first: North signal waits while a train is in West.
  const made = O.exampleFirst(crossings[0].lines[0].behind, crossings[0].lines[1].signals);
  for (const r of made.rules) E.addRule(config, r);
  assert.deepEqual(plain(config.logic.plan.rules), [{ on: { mast: "North signal" }, kind: "stopWhile", when: { block: "West", is: "occupied" } }]);
  assert.deepEqual(errors(config), []);
  // A West train waits (East is occupied, so its route can't be set), then a
  // North train arrives with its way clear: it waits too, with nothing taken.
  const run = (table) => {
    const engine = Engine.createEngine(table, { logic: "on", broker: "connected" });
    const scan = (n) => { for (let i = 0; i < n; i += 1) engine.scan(); };
    scan(1);
    engine.event({ sensor: "East current", is: "occupied" });
    engine.event({ sensor: "West current", is: "occupied" });
    scan(5);
    engine.event({ sensor: "North current", is: "occupied" });
    scan(5);
    const north = engine.state().masts["North signal"];
    // East clears: West's train goes first.
    engine.event({ sensor: "East current", is: "clear" });
    scan(5);
    return { north, west: engine.state().masts["West signal"] };
  };
  const first = run(plain(L.logicTable(config)));
  assert.equal(first.north, "R292", "North waits while a train is in West");
  assert.notEqual(first.west, "R292", "then West goes");
  // Without the example, North would have taken the diamond first.
  config.logic.plan.rules = [];
  assert.notEqual(run(plain(L.logicTable(config))).north, "R292");
});

if (!process.exitCode) console.log("\nAll plan rules tests passed.");
