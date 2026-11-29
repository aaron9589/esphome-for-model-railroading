// Try it on the Field Logic page's drawing (docs/field-logic-plan-spec.md,
// Try it; work item TP 8): the same picture, live. Click a block to put a
// train in or take it out, a turnout to throw it, a button to press it, a
// switch to flip it, a signal to pick it (then ask for its route or cancel
// it, as its button or CATS would), and flip Auto/Manual. Time runs as it
// does on the board, in real time (Pause stops it). Run a train from a
// signal along the routes its turnouts are set for, a block every few seconds. Taken track is shaded, a
// set route is green, locked turnouts show a lock; a list says what
// happened, and the panel why the picked signal shows what it does.
// A block's own sensor and a break's sensor are told apart: clicking a block
// is a train in it, clicking a violet break a train over its sensor, and a
// block held only by a break's sensor is drawn dashed. A train run over a
// break with a sensor shows its tail held there (trainSteps).
// The session is logic-try.js; the picture is logic-ui-plan.js. Pure parts
// (pathFrom, overlay) are checked by test/plan-try.test.js.
(function (global) {
  const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
  const list = (value) => (Array.isArray(value) ? value : []);
  const PART = "logic-plan-try";
  const T = () => global.EsphomeMrLogicTry;
  const U = () => global.EsphomeMrLogicUiPlan;
  const B = () => global.EsphomeMrPlanBuilder;
  const E = () => global.EsphomeMrPlanEdit;
  const SEP = "\u0000";

  const TEXT = Object.freeze({
    card: "Try it",
    intro: "Click a block to put a train in or take it out, a violet block break for a train over its sensor, a turnout to throw it, a button to press it, a switch or MQTT topic to flip it. Pick a signal to ask for its route. Nothing here touches the layout.",
    gridLabel: "The drawing, live",
    auto: "Auto",
    manual: "Manual",
    autoIs: (on) => (on ? "The board is in Auto: it asks for a route when a train arrives at a signal." : "The board is in Manual: a route is asked for by its signal's button, or by CATS or JMRI clearing it."),
    flipAuto: (on) => (on ? "Switch to Manual" : "Switch to Auto"),
    pause: "Pause",
    resume: "Carry on",
    paused: "Paused.",
    again: "Start again",
    time: (s) => `${(Number(s) || 0).toFixed(1)} s`,
    runFrom: "Run a train from",
    runNone: "Pick a signal…",
    run: "Run a train",
    running: "The train is running…",
    noPath: "There is no way on from that signal with the turnouts as they are.",
    signalTitle: (mast) => `Signal ${mast}`,
    shows: (meaning) => `Shows ${meaning}.`,
    ask: "Ask for a route",
    cancel: "Cancel its route",
    askHint: "As its button, or CATS clearing it, would: it asks only in Manual, or for a Manual only signal. The route is tried once: if it can't be set now, nothing happens.",
    why: "Why",
    turnoutTitle: (name) => `Turnout ${name}`,
    happened: "What happened",
    nothingYet: "Nothing yet.",
    legend: Object.freeze({ train: "A train", taken: "Track taken by a route", route: "A route set, waiting for its train", locked: "Locked" }),
    // Shown when a break has a sensor set up.
    legendBreaks: Object.freeze({ held: "Held occupied only by a sensor at a break", sensor: "A break's sensor seeing a train" }),
    // The sensors at breaks, and what each holds.
    breaks: "Sensors at block breaks",
    breaksHint: "A sensor at a break holds the blocks on both sides. Without one, a block reads clear as soon as its own sensor stops seeing the train, even with an unpowered car still in it. Click a violet break on the drawing, or Flip here.",
    breakName: (blocks) => [].concat(blocks).join(" | "),
    breakSees: (blocks) => `Sees a train: holds ${[].concat(blocks).join(" and ")} occupied`,
    breakClear: "Sees nothing",
    breakFlip: "Flip",
    // What Run a train is doing, step by step.
    train: Object.freeze({
      in: (b) => `The train is in ${b}: its own sensor sees it.`,
      unseen: (b) => `The train is in ${b}, but no sensor of its own sees it there.`,
      over: (a, b) => `The front of the train is over the break between ${a} and ${b}: its sensor holds both blocks occupied.`,
      outHeld: (a) => `The last powered car has left ${a}, so its own sensor sees nothing. The sensor at the break still sees the cars behind, so ${a} stays occupied.`,
      outClear: (a) => `The last powered car has left ${a}, so its own sensor sees nothing. With no sensor at the break, ${a} reads clear now, even with an unpowered car still in it.`,
      past: (a) => `The last car is past the break: ${a} is clear.`,
      leaves: (b) => `The train has left ${b}.`,
    }),
    // The pieces on the panel, and what each is now.
    onPanel: "On the panel",
    onPanelHint: "What each of your pieces is now. Flip a switch or MQTT topic, or press a button, here or on the drawing.",
    value: Object.freeze({
      on: "On",
      off: "Off",
      said: (payload) => `Last said "${payload}"`,
      notHeard: "Nothing heard yet: reads off",
      lit: "Lit",
      flashing: "Flashing",
      dark: "Off",
      unread: "No rule reads it",
    }),
    flip: "Flip",
    press: "Press",
  });

  // Run a train: a block every few seconds, in real time.
  const TRAIN_MS = 3000;

  const COLOURS = Object.freeze({ stop: "#dc2626", restricting: "#dc2626", approach: "#f59e0b", advance: "#84cc16", clear: "#16a34a", dark: "#4b5563" });

  // ===== Pure ================================================================

  /**
   * Your pieces and what each is now, in the order they were put on the
   * drawing: [{ kind, name, value, words, act }]. `inputs` are the session's,
   * `lamps` the engine's lamp lights, `heard` the MQTT topics flipped since
   * the start (one never flipped has heard nothing, so it reads off, as on
   * the board). `act` is "flip", "press", or "" when nothing can change it:
   * a lamp, or a piece no rule reads (the session has no input for it).
   */
  function panelOf(config, inputs, lamps, heard) {
    const valueOf = (key) => list(inputs).find((i) => i.key === key)?.value;
    const out = [];
    for (const p of list(config?.logic?.plan?.pieces)) {
      if (!isObject(p) || !p.name) continue;
      const name = String(p.name);
      const V = TEXT.value;
      if (p.kind === "lamp") {
        const light = (lamps || {})[name] || "off";
        out.push({ kind: "lamp", name, value: light, words: light === "flash" ? V.flashing : light === "off" ? V.dark : V.lit, act: "" });
        continue;
      }
      const isButton = p.kind === "button";
      const value = valueOf(`${isButton ? "button" : "switch"}${SEP}${name}`);
      if (value === undefined) {
        out.push({ kind: p.kind, name, value: "", words: V.unread, act: "" });
      } else if (isButton) {
        out.push({ kind: "button", name, value, words: "", act: "press" });
      } else if (p.kind === "topic") {
        const payload = String((value === "on" ? p.payloadOn : p.payloadOff) ?? "").trim();
        const words = !(heard && heard.has(name)) ? V.notHeard : payload ? V.said(payload) : value === "on" ? V.on : V.off;
        out.push({ kind: "topic", name, value, words, act: "flip" });
      } else {
        out.push({ kind: p.kind, name, value, words: value === "on" ? V.on : V.off, act: "flip" });
      }
    }
    return out;
  }

  /**
   * The blocks a train runs through from a signal: the block behind it, then
   * each route the turnouts (`positions`: { turnout: "closed" | "thrown" })
   * are set for, signal after signal, to an end. Block names, in order.
   */
  function pathFrom(config, mast, positions) {
    const t = B().trace(config);
    const blockOf = (region) => t.regionBlock.get(region)?.name;
    let signal = t.signals.find((s) => s.mast === mast);
    if (!signal) return [];
    const path = [];
    const add = (name) => { if (name && !path.includes(name)) path.push(name); };
    add(blockOf(signal.behind));
    for (let hops = 0; signal && hops < 40; hops += 1) {
      const route = list(signal.routes).find((r) => list(r.turnouts).every((x) => (positions[x.turnout] || "closed") === x.position));
      if (!route) break;
      for (const region of list(route.regions)) add(blockOf(region));
      signal = route.next ? t.signals.find((s) => s.mast === route.next) : null;
    }
    return path;
  }

  // A block's own sensors, as the drawing names them.
  const ownSensors = (config, block) => list(list(config?.logic?.plan?.blocks).find((b) => isObject(b) && b.name === block)?.sensors)
    .filter((m) => typeof m === "string" || isObject(m));

  /**
   * What Run a train does along `path` (block names, in order): [{ act, note }]
   * with `act` "in" or "out" (`block`: its own sensors see the train, or no
   * longer do), "over" or "past" (`at`, `sensors`: the train reaches a break
   * whose sensor is set up, or its last car has passed it), or "note" (a
   * block no sensor of its own sees: nothing changes). Between two blocks with
   * such a break the train's tail is held there: over, in, out, past; with
   * none, in then out, and the block behind reads clear at once.
   */
  function trainSteps(config, path) {
    const W = TEXT.train;
    const breaks = list(U().breakSensors(config)).filter((b) => b.ready);
    const between = (a, b) => breaks.find((x) => x.blocks.includes(a) && x.blocks.includes(b));
    const seen = (block) => ownSensors(config, block).length > 0;
    const steps = [];
    list(path).forEach((block, i) => {
      const prev = i > 0 ? path[i - 1] : null;
      const brk = prev ? between(prev, block) : null;
      if (brk) steps.push({ act: "over", at: brk.at, sensors: brk.sensors, note: W.over(prev, block) });
      steps.push(seen(block) ? { act: "in", block, note: W.in(block) } : { act: "note", note: W.unseen(block) });
      if (prev && seen(prev)) steps.push({ act: "out", block: prev, note: brk ? W.outHeld(prev) : W.outClear(prev) });
      if (brk) steps.push({ act: "past", at: brk.at, sensors: brk.sensors, note: W.past(prev) });
    });
    const last = list(path)[list(path).length - 1];
    if (last && seen(last)) steps.push({ act: "out", block: last, note: W.leaves(last) });
    return steps;
  }

  // A sensor's input in the session: this board's by name, or another board's.
  const sensorKey = (session, m) => (isObject(m) ? session.find("sensor", m.sensor, m.board) : session.find("sensor", m));
  function sensorOn(session, m) {
    const key = sensorKey(session, m);
    const value = session.inputs().find((i) => i.key === key)?.value;
    return value === "occupied" || value === "unknown";
  }
  function setSensors(session, sensors, on) {
    for (const m of list(sensors)) session.setInput(sensorKey(session, m), on ? "occupied" : "clear");
  }

  /**
   * The blocks held occupied only by a sensor at a break now: a set break's
   * sensor sees a train, and none of the block's own sensors do.
   */
  function heldBlocks(config, session) {
    const held = new Set();
    for (const brk of list(U().breakSensors(config)).filter((b) => b.ready)) {
      if (!brk.sensors.some((m) => sensorOn(session, m))) continue;
      for (const block of brk.blocks) if (!ownSensors(config, block).some((m) => sensorOn(session, m))) held.add(block);
    }
    return held;
  }

  /**
   * What each block is now, for the picture: { [block]: "train" | "route" |
   * "taken" | "" }. A route is set (green) while its rule holds a section of
   * the block and its train has not entered it; taken (shaded) once it has.
   */
  function overlay(board, view) {
    const out = {};
    const sections = new Map(list(view.sections).map((s) => [s.name, s]));
    for (const res of list(board.logic?.resources)) {
      const s = sections.get(res.name);
      if (!s || s.state === "IDLE") continue;
      const look = s.state === "ACTIVE" ? "route" : "taken";
      for (const block of list(res.blocks)) if (typeof block === "string" && out[block] !== "route") out[block] = look;
    }
    return out;
  }

  // ===== The page ============================================================

  const state = { config: null, session: null, selected: null, from: "", running: false, paused: false, heard: new Set(), note: "" };

  // The clock: time runs in real time while the drawing is on the page, a
  // scan each tenth of a second, and the page is drawn again only when what
  // it shows has changed (not while a list is open, which a redraw would
  // close, nor while a mouse button is down). A tab in the background catches up at most a second at a time.
  const TICK_MS = 100;
  const clock = { timer: null, last: 0, seen: "", redraw: null, down: false, listening: false };
  const nowMs = () => (global.performance?.now ? global.performance.now() : Date.now());
  const looksOf = (view) => JSON.stringify([view.masts.map((m) => m.aspect), view.sections.map((s) => s.state),
    view.turnouts.map((t) => [t.position, t.locked]), view.rules.map((r) => r.phase), view.auto, view.lamps, view.panel, view.log.length]);

  function tick() {
    const grid = global.document?.getElementById?.("logic-try-grid");
    if (!grid || !state.session) {
      clearInterval(clock.timer);
      clock.timer = null;
      return;
    }
    const now = nowMs();
    const scans = Math.floor((now - clock.last) / TICK_MS);
    if (state.paused || scans < 1) {
      if (state.paused) clock.last = now;
      return;
    }
    clock.last = scans > 10 ? now : clock.last + scans * TICK_MS;
    for (let i = 0; i < Math.min(scans, 10); i += 1) state.session.step();
    const view = state.session.view();
    const time = global.document.getElementById("logic-try-time");
    if (time) time.textContent = TEXT.time(view.time / 1000);
    const looks = looksOf(view);
    const open = global.document.activeElement;
    // Not mid-click either: a redraw between press and release loses the click.
    if (looks === clock.seen || clock.down || (open?.tagName === "SELECT" && open.closest?.(`#${PART}`))) return;
    clock.seen = looks;
    clock.redraw?.();
  }

  function startClock(redraw) {
    clock.redraw = redraw;
    clock.seen = looksOf(state.session.view());
    if (clock.timer || typeof setInterval !== "function" || !global.document) return;
    if (!clock.listening) {
      clock.listening = true;
      global.document.addEventListener("pointerdown", () => { clock.down = true; }, true);
      for (const name of ["pointerup", "pointercancel"]) global.document.addEventListener(name, () => { clock.down = false; }, true);
    }
    clock.last = nowMs();
    clock.timer = setInterval(tick, TICK_MS);
  }
  const SVG = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}, text) => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text, onClick, className = "") => {
    const b = el("button", className, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };

  function sessionOf(config) {
    const table = JSON.stringify(global.EsphomeMrLogicYaml.logicTable(config));
    if (state.config !== config || state.table !== table || !state.session) {
      Object.assign(state, { config, table, session: T().createSession(config), selected: null, running: false, paused: false, heard: new Set(), note: "" });
      state.session?.advance(1000);
    }
    return state.session;
  }

  const keyOf = (session, kind, name) => session.inputs().find((i) => i.key === `${kind}${SEP}${name}`)?.key || null;

  // An MQTT topic flipped: it has now heard a message.
  function flipTopic(session, name) {
    if (!keyOf(session, "switch", name)) return;
    if (state.heard.has(name)) press(session, "switch", name);
    else {
      // Its first message: the on one (it already reads off).
      session.setInput(keyOf(session, "switch", name), "on");
      state.heard.add(name);
    }
  }

  function press(session, kind, name) {
    const key = keyOf(session, kind, name);
    if (!key) return;
    if (kind === "button") {
      session.setInput(key, "pressed");
      session.setInput(key, "released");
    } else {
      const now = session.inputs().find((i) => i.key === key)?.value;
      session.setInput(key, now === "on" ? "off" : "on");
    }
  }

  function render(root, config, ctx, ui) {
    const session = sessionOf(config);
    const card = ui.card(PART, TEXT.card);
    if (!session) {
      root.append(card);
      return;
    }
    card.append(ui.paragraph(TEXT.intro, "hint"));
    const view = session.view();
    const engineState = { auto: view.auto, lamps: view.lamps || {}, panel: view.panel || {} };
    const redraw = (focus) => {
      const had = focus || (document.activeElement?.id ? `#${document.activeElement.id}` : "");
      ctx.render();
      if (had) document.querySelector(had)?.focus({ preventScroll: true });
    };

    // Controls: Auto/Manual, pause, start again, run a train.
    const bar = el("div", "plan-tools");
    const autoOn = engineState.auto !== "off";
    const flip = button(TEXT.flipAuto(autoOn), () => {
      session.event({ auto: autoOn ? "off" : "on" });
      redraw("#logic-try-auto");
    });
    flip.id = "logic-try-auto";
    const pause = button(state.paused ? TEXT.resume : TEXT.pause, () => {
      state.paused = !state.paused;
      clock.last = nowMs();
      redraw("#logic-try-pause");
    });
    pause.id = "logic-try-pause";
    bar.append(flip, pause,
      button(TEXT.again, () => { session.reset(); session.advance(1000); state.selected = null; state.paused = false; state.heard = new Set(); state.note = ""; redraw(); }));
    const said = ui.paragraph(`${TEXT.autoIs(autoOn)} `, "hint");
    const time = el("span", "", TEXT.time(view.time / 1000));
    time.id = "logic-try-time";
    said.append(time, state.paused ? ` ${TEXT.paused}` : "");
    card.append(bar, said);

    const signals = list(config.logic.plan?.breaks).flatMap((b) => list(b?.signals).map((s) => s?.mast)).filter(Boolean);
    const run = el("div", "plan-run");
    const from = ctx.field(TEXT.runFrom, state.from, (v) => { state.from = v; }, {
      select: [{ value: "", label: TEXT.runNone }, ...signals.map((m) => ({ value: m, label: m }))],
    });
    from.querySelector("select").id = "logic-try-from";
    const go = button(state.running ? TEXT.running : TEXT.run, () => {
      if (!state.from || state.running) return;
      const positions = Object.fromEntries(view.turnouts.map((t) => [t.name, t.position]));
      const path = pathFrom(config, state.from, positions);
      if (path.length < 2) return ctx.flash("err", TEXT.noPath);
      // One step at a time, the picture drawn again after each: a block's own
      // sensors, and a break's sensor as the train passes over it.
      const moves = trainSteps(config, path).map((step) => () => {
        state.note = step.note;
        if (step.act === "in" || step.act === "out") setSensors(session, ownSensors(config, step.block), step.act === "in");
        else if (step.act === "over" || step.act === "past") setSensors(session, step.sensors, step.act === "over");
      });
      state.running = true;
      const next = () => {
        const move = moves.shift();
        if (!move) {
          state.running = false;
          state.note = "";
          return redraw();
        }
        // Paused: the train waits too.
        if (state.paused) return setTimeout(next, 250);
        move();
        redraw();
        setTimeout(next, TRAIN_MS);
      };
      next();
    }, "primary");
    go.id = "logic-try-run";
    go.disabled = state.running;
    run.append(from, go);
    card.append(run);
    if (state.note) {
      const note = ui.paragraph(state.note, "hint plan-train-note");
      note.id = "logic-try-note";
      card.append(note);
    }

    // The picture, live.
    const shape = U().layout(config);
    const drawing = U().drawPicture(config, shape, "select", [], []);
    drawing.id = "logic-try-grid";
    drawing.setAttribute("aria-label", TEXT.gridLabel);
    const px = (v) => Math.round(v * U().CELL * 10) / 10;
    const looks = overlay(session.board, view);
    const held = heldBlocks(config, session);
    for (const piece of shape.pieces) {
      if (!piece.block) continue;
      const train = session.blockOccupied(piece.block);
      const look = train ? (held.has(piece.block) ? "held" : "train") : looks[piece.block] || "";
      if (!look) continue;
      drawing.append(svg("line", { class: `plan-live is-${look}`, x1: px(piece.a[0]), y1: px(piece.a[1]), x2: px(piece.b[0]), y2: px(piece.b[1]) }));
    }
    // A break's sensor seeing a train.
    const breaks = list(U().breakSensors(config)).filter((b) => b.ready);
    for (const brk of breaks) {
      if (brk.sensors.some((m) => sensorOn(session, m))) drawing.append(svg("circle", { class: "plan-live-break", cx: px(brk.at[0]), cy: px(brk.at[1]), r: 8 }));
    }
    const masts = new Map(view.masts.map((m) => [m.name, m]));
    for (const s of shape.signals) {
      const m = masts.get(s.mast);
      const colour = !m?.aspect ? COLOURS.dark : m.aspect === "dark" ? COLOURS.dark : COLOURS[m.tag] || COLOURS.stop;
      drawing.append(svg("circle", { class: "plan-live-lamp", cx: px(s.head[0]), cy: px(s.head[1]), r: 7, fill: colour }));
    }
    const turnoutAt = new Map(list(config.logic.plan?.points).filter((p) => isObject(p) && p.turnout).map((p) => [p.turnout, p.at]));
    for (const t of view.turnouts) {
      const at = turnoutAt.get(t.name);
      if (!at) continue;
      drawing.append(svg("text", { class: "plan-live-turnout", x: px(at[0]), y: px(at[1]) + 22, "text-anchor": "middle" }, t.position === "thrown" ? "T" : "C"));
      if (t.locked || engineState.panel[t.name]) drawing.append(svg("rect", { class: "plan-live-lock", x: px(at[0]) + 9, y: px(at[1]) - 18, width: 9, height: 8, rx: 1 }));
    }
    const pieces = panelOf(config, session.inputs(), engineState.lamps, state.heard);
    for (const f of list(shape.fascia)) {
      const light = engineState.lamps[f.name];
      // An MQTT topic is a switch to the rules: flipped here as one.
      const on = f.kind === "switch" || f.kind === "topic" ? session.inputs().find((i) => i.key === `switch${SEP}${f.name}`)?.value === "on" : f.kind === "lamp" ? light && light !== "off" : false;
      if (on) drawing.append(svg("rect", { class: `plan-live-piece${light === "flash" ? " is-flash" : ""}`, x: px(f.at[0]) - 10, y: px(f.at[1]) - 10, width: 20, height: 20, rx: 4 }));
      // What it is now, beside it.
      const now = pieces.find((p) => p.name === f.name);
      if (now?.words && now.words !== TEXT.value.unread) drawing.append(svg("text", { class: `plan-live-value${now.value === "on" || (now.kind === "lamp" && now.value !== "off") ? " is-on" : ""}`, x: px(f.at[0]) + 14, y: px(f.at[1]) + 4 }, now.words));
    }
    if (state.selected?.kind === "point") drawing.append(svg("circle", { class: "plan-picked", cx: px(state.selected.at[0]), cy: px(state.selected.at[1]), r: 13 }));

    // Clicks: a block, a turnout, a piece, a signal.
    drawing.addEventListener("click", (event) => {
      if (state.running) return;
      const box = drawing.getBoundingClientRect();
      const v = shape.view;
      const x = v.x - 0.5 + ((event.clientX - box.left) / box.width) * v.w;
      const y = v.y - 0.5 + ((event.clientY - box.top) / box.height) * v.h;
      const found = U().pick(shape, x, y);
      if (!found) return;
      if (found.kind === "fascia") {
        const piece = list(shape.fascia).find((f) => f.name === found.name);
        if (piece?.kind === "button" || piece?.kind === "switch") press(session, piece.kind, piece.name);
        else if (piece?.kind === "topic") flipTopic(session, piece.name);
      } else if (found.kind === "piece") {
        const block = E().blockAt(config, found.a, found.b)?.name;
        // Its own sensors: a break's sensor may hold it too.
        const mine = block ? ownSensors(config, block) : [];
        if (mine.length) setSensors(session, mine, !mine.some((m) => sensorOn(session, m)));
        else if (block) session.setBlock(block, !session.blockOccupied(block));
      } else if (found.kind === "point" && !shape.signals.some((s) => Math.hypot(s.head[0] - x, s.head[1] - y) <= 0.3)
        && breaks.some((b) => b.at[0] === found.at[0] && b.at[1] === found.at[1])) {
        // A train over a break's sensor (not its signal's head).
        const brk = breaks.find((b) => b.at[0] === found.at[0] && b.at[1] === found.at[1]);
        setSensors(session, brk.sensors, !brk.sensors.some((m) => sensorOn(session, m)));
      } else if (found.kind === "point") {
        const turnout = list(config.logic.plan.points).find((p) => isObject(p) && p.turnout && p.at[0] === found.at[0] && p.at[1] === found.at[1])?.turnout;
        if (turnout) {
          const now = view.turnouts.find((t) => t.name === turnout);
          if (!now?.locked && !engineState.panel[turnout]) session.setTurnout(turnout, now?.position === "thrown" ? "closed" : "thrown");
        }
        state.selected = found;
      }
      redraw("#logic-try-grid");
    });

    // The whole width for the drawing: the panel goes under it.
    const body = el("div", "plan-body is-try");
    const left = el("div", "plan-left");
    const wrap = el("div", "plan-wrap");
    wrap.append(drawing);
    left.append(wrap);
    const legend = el("p", "hint plan-legend");
    for (const [k, words] of Object.entries({ ...TEXT.legend, ...(breaks.length ? TEXT.legendBreaks : {}) })) {
      const chip = el("span", `plan-chip is-${k}`);
      legend.append(chip, ` ${words} `);
    }
    left.append(legend);
    body.append(left);

    // The panel: the picked signal, and what happened.
    const panel = el("aside", "plan-panel");
    const brk = state.selected?.kind === "point" ? E().breakAt(config.logic.plan, state.selected.at) : null;
    for (const s of list(brk?.signals).filter((x) => x?.mast)) {
      const m = masts.get(s.mast);
      panel.append(el("h4", "", TEXT.signalTitle(s.mast)), el("p", "card-copy", TEXT.shows(m?.meaning || "")));
      const row = el("div", "plan-tools");
      const hold = (held) => session.event({ jmri: s.mast, message: `R292; Lit; ${held ? "Held" : "Unheld"}` });
      row.append(button(TEXT.ask, () => { hold(true); hold(false); redraw(); }), button(TEXT.cancel, () => { hold(true); redraw(); }));
      panel.append(row, el("p", "hint", TEXT.askHint));
      const why = global.EsphomeMrLogic?.explainMast?.(session.board, s.mast);
      if (Array.isArray(why) && why.length) {
        panel.append(el("h5", "", TEXT.why));
        for (const line of why.slice(0, 6)) panel.append(el("p", "hint", typeof line === "string" ? line : line?.text || ""));
      }
    }
    // The sensors at breaks, and what each holds now.
    if (breaks.length) {
      panel.append(el("h5", "", TEXT.breaks), el("p", "hint", TEXT.breaksHint));
      const rows = el("ul", "plan-breaks");
      breaks.forEach((brk, i) => {
        const on = brk.sensors.some((m) => sensorOn(session, m));
        const row = el("li", "");
        const act = button(TEXT.breakFlip, () => { setSensors(session, brk.sensors, !on); redraw(`#logic-try-break-${i}`); }, "link-button");
        act.id = `logic-try-break-${i}`;
        row.append(el("strong", "", TEXT.breakName(brk.blocks)), " ", el("span", `plan-break-value${on ? " is-on" : ""}`, on ? TEXT.breakSees(brk.blocks) : TEXT.breakClear), " ", act);
        rows.append(row);
      });
      panel.append(rows);
    }
    // Your pieces, and what each is now.
    if (pieces.length) {
      panel.append(el("h5", "", TEXT.onPanel), el("p", "hint", TEXT.onPanelHint));
      const rows = el("ul", "plan-pieces");
      pieces.forEach((p, i) => {
        const row = el("li", `is-${p.kind}`);
        row.append(el("strong", "", p.name), " ", el("span", `plan-piece-value${p.value === "on" || (p.kind === "lamp" && p.value !== "off") ? " is-on" : ""}`, p.words));
        if (p.act) {
          const act = button(p.act === "press" ? TEXT.press : TEXT.flip, () => {
            if (p.act === "press") press(session, "button", p.name);
            else if (p.kind === "topic") flipTopic(session, p.name);
            else press(session, "switch", p.name);
            redraw(`#logic-try-piece-${i}`);
          }, "link-button");
          act.id = `logic-try-piece-${i}`;
          row.append(" ", act);
        }
        rows.append(row);
      });
      panel.append(rows);
    }
    panel.append(el("h5", "", TEXT.happened));
    const entries = view.log.slice(-12).reverse();
    if (!entries.length) panel.append(el("p", "hint", TEXT.nothingYet));
    const logList = el("ul", "plan-log");
    for (const entry of entries) logList.append(el("li", "", `${TEXT.time(entry.time / 1000)}: ${entry.text}`));
    panel.append(logList);
    if (global.EsphomeMrLogicUiField) panel.append(global.EsphomeMrLogicUiField.nextButton(config, ctx, "try"));
    body.append(panel);
    card.append(body);
    root.append(card);
    startClock(() => redraw());
  }

  global.EsphomeMrLogicUiPlanTry = { TEXT, PART, pathFrom, overlay, panelOf, trainSteps, heldBlocks };

  if (global.EsphomeMrLogicUi) {
    global.EsphomeMrLogicUi.registerPart({
      id: PART, order: 34, modes: ["field"], text: TEXT,
      show: (config) => global.EsphomeMrLogicUiField?.currentStep(config) === "try" && !!config?.logic?.plan,
      render,
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
