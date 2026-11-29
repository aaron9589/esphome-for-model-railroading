// Your own pieces and rules on the Field Logic page (docs/field-logic-plan-
// spec.md, Your own pieces and rules; work item TP 7). Pure: the rule words,
// a rule as one sentence, what a rule reads (for the dotted lines on the
// drawing), the conditions the editor offers, and the examples, which write
// ordinary pieces and rules and are then forgotten. logic-ui-plan.js draws
// them; plan-builder.js turns them into the rule table. Checked by
// test/plan-rules.test.js.
(function (global) {
  const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
  const list = (value) => (Array.isArray(value) ? value : []);
  const text = (value) => (typeof value === "string" ? value.trim() : "");

  const TEXT = Object.freeze({
    kinds: Object.freeze({ button: "Button", switch: "Switch", lamp: "Lamp", topic: "MQTT topic" }),
    pieceHint: Object.freeze({
      button: "A push button on the fascia, wired to GND.",
      switch: "A toggle on the fascia, wired to GND: on when closed.",
      lamp: "An LED on the fascia.",
      topic: "A message from somewhere else on MQTT, such as a JMRI sensor or another program. It is on after its on message and off after its off message, and off until the board has heard one. Other messages change nothing.",
    }),
    // The rule words, by what a rule is on.
    rules: Object.freeze({
      stopWhile: "Keep at Stop while",
      stopUnless: "Keep at Stop unless",
      approachWhile: "No better than Approach while",
      lockWhile: "Lock it while",
      ownButtonsWhile: "Only its own buttons move it while",
      lightWhile: "Light while",
      flashWhile: "Flash while",
    }),
    ruleHint: Object.freeze({
      stopWhile: "A rule can only hold a signal back. It never clears one past what the drawing allows.",
      stopUnless: "A rule can only hold a signal back. It never clears one past what the drawing allows.",
      approachWhile: "A rule can only hold a signal back. It never clears one past what the drawing allows.",
      ownButtonsWhile: "JMRI, CATS and rules can't move it; its fascia buttons can.",
    }),
    // What a rule means, in plain words: who does what, then when.
    means: Object.freeze({
      doing: Object.freeze({
        stopWhile: (t) => `${t} is held at Stop`,
        stopUnless: (t) => `${t} can clear`,
        approachWhile: (t) => `${t} shows no better than Approach`,
        lockWhile: (t) => `${t} is locked`,
        ownButtonsWhile: (t) => `${t} listens to its own buttons alone`,
        lightWhile: (t) => `${t} is lit`,
        flashWhile: (t) => `${t} flashes`,
      }),
      one: "while that is true",
      onlyOne: "only while that is true",
      both: "only while both are true at once",
      all: (n) => `only while all ${n} are true at once`,
      any: "while any one of them is true",
      // What it does to the signal's routes.
      // A rule that reads a linked board's items.
      remote: "While a linked board can't be heard, its blocks read occupied, its signals at Stop and its turnouts in neither position.",
      routes: Object.freeze({
        stopWhile: "While it is held, the board doesn't set or lock a route for it, and drops one already set.",
        stopUnless: "Until then, the board doesn't set or lock a route for it, and drops one already set.",
        approachWhile: "Its route is still set, since it can still clear to Approach.",
      }),
    }),
    // What a signal's rule does on each of its routes.
    onRoutes: "On each route:",
    route: Object.freeze({
      // It always holds the signal back on this route.
      always: Object.freeze({
        stopWhile: (to, facts) => `To ${to}: never clears, since this route needs ${facts}.`,
        stopUnless: (to, facts) => `To ${to}: never clears, since this route needs ${facts}.`,
        approachWhile: (to, facts) => `To ${to}: never better than Approach, since this route needs ${facts}.`,
      }),
      // It never applies on this route.
      never: (to, facts) => `To ${to}: this rule never holds it back, since this route needs ${facts}.`,
      // It depends on the rest.
      depends: Object.freeze({
        stopWhile: (to, words) => `To ${to}: held at Stop while ${words}.`,
        stopUnless: (to, words) => `To ${to}: clears only when ${words}.`,
        approachWhile: (to, words) => `To ${to}: no better than Approach while ${words}.`,
      }),
      fact: Object.freeze({
        turnout: (t, position) => `${t} ${position}`,
        clear: (b) => `${b} clear`,
      }),
    }),
    number: (n) => ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] || String(n),
    and: "and",
    or: "or",
    // A condition, in words.
    says: Object.freeze({
      occupied: (b) => `${b} is occupied`,
      clear: (b) => `${b} is clear`,
      occupiedFor: (b, t) => `${b} has had a train in it for ${t}`,
      closed: (t) => `${t} is closed`,
      thrown: (t) => `${t} is thrown`,
      stop: (m) => `${m} is at Stop`,
      notStop: (m) => `${m} is not at Stop`,
      stopFor: (m, t) => `${m} has shown Stop for ${t}`,
      on: (w) => `${w} is on`,
      off: (w) => `${w} is off`,
      pressed: (b, t) => `${b} was pressed in the last ${t}`,
      said: (w, payload) => `${w} last said "${payload}"`,
      // An item on a linked board.
      onBoard: (item, board) => `${item} on ${board}`,
      something: "something the page can't put in words",
    }),
    seconds: (n) => (n === 1 ? "1 second" : `${n} seconds`),
    // The examples.
    examples: Object.freeze({
      hold: "Example: hold this signal until a button is pressed",
      holdButton: (mast) => `${mast} go`,
      local: "Example: hand this turnout to a local panel",
      localSwitch: (turnout) => `${turnout} local`,
      localLamp: (turnout) => `${turnout} lamp`,
      first: "Example: let this line go first at the crossing",
    }),
  });

  const ON = Object.freeze({ mast: ["stopWhile", "stopUnless", "approachWhile"], turnout: ["lockWhile", "ownButtonsWhile"], lamp: ["lightWhile", "flashWhile"] });

  const secondsOf = (t) => {
    const m = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(String(t || ""));
    if (!m) return String(t || "");
    const n = parseFloat(m[1]) / (m[2] === "ms" ? 1000 : 1);
    return TEXT.seconds(n);
  };

  // An MQTT topic piece by name, from the plan's pieces, or null.
  const topicPiece = (pieces, name) => list(pieces).find((p) => isObject(p) && p.kind === "topic" && p.name === name) || null;

  /**
   * One condition in words. `pieces` (the plan's) lets an MQTT topic piece
   * say the message it reads.
   */
  function sayCondition(c, pieces) {
    if (!isObject(c)) return TEXT.says.something;
    if (c.all || c.any) {
      const parts = list(c.all || c.any).map((part) => sayCondition(part, pieces));
      return parts.join(` ${c.all ? TEXT.and : TEXT.or} `);
    }
    // An item's name, with its board when it is on a linked one.
    const named = (cond, item) => (cond.board ? TEXT.says.onBoard(item, cond.board) : item);
    if (c.not && isObject(c.not) && c.not.mast !== undefined && [].concat(c.not.is)[0] === "stop") return TEXT.says.notStop(named(c.not, c.not.mast));
    if (c.block !== undefined || c.sensor !== undefined) {
      const name = named(c, c.block ?? c.sensor);
      if (c.for) return TEXT.says.occupiedFor(name, secondsOf(c.for));
      return c.is === "clear" ? TEXT.says.clear(name) : TEXT.says.occupied(name);
    }
    if (c.turnout !== undefined) return c.is === "thrown" ? TEXT.says.thrown(named(c, c.turnout)) : TEXT.says.closed(named(c, c.turnout));
    if (c.mast !== undefined) return c.for ? TEXT.says.stopFor(named(c, c.mast), secondsOf(c.for)) : TEXT.says.stop(named(c, c.mast));
    if (c.switch !== undefined) {
      const topic = topicPiece(pieces, c.switch);
      const payload = topic && text(c.is === "off" ? topic.payloadOff : topic.payloadOn);
      if (payload) return TEXT.says.said(c.switch, payload);
      return c.is === "off" ? TEXT.says.off(c.switch) : TEXT.says.on(c.switch);
    }
    if (c.button !== undefined) return TEXT.says.pressed(c.button, secondsOf(c.within || "30s"));
    return TEXT.says.something;
  }

  /** A rule as one sentence, as the page shows it on its signal, turnout or lamp. */
  function sentence(rule, pieces) {
    return `${TEXT.rules[rule?.kind] || rule?.kind}: ${sayCondition(rule?.when, pieces)}.`;
  }

  /**
   * What a rule means, in plain words, for the line under it and the form:
   * who does what, and when, by how its conditions join; for a signal, what
   * it does to its routes. `kind`, `on` and `when` as stored; "" with no
   * condition yet.
   */
  function meaning(rule) {
    const thing = thingOf(rule);
    const doing = TEXT.means.doing[rule?.kind];
    const { join, parts } = partsOf(rule?.when);
    if (!thing || !doing || !parts.length) return "";
    const when = parts.length === 1 ? (rule.kind === "stopUnless" ? TEXT.means.onlyOne : TEXT.means.one)
      : join === "any" ? TEXT.means.any : parts.length === 2 ? TEXT.means.both : TEXT.means.all(TEXT.number(parts.length));
    const routes = thing.kind === "mast" ? TEXT.means.routes[rule.kind] : "";
    // A linked board's items read as the safe value while it can't be heard.
    const remote = JSON.stringify(rule.when).includes('"board":') ? TEXT.means.remote : "";
    return [`${doing(thing.name)} ${when}.`, routes, remote].filter(Boolean).join(" ");
  }

  /**
   * A condition read against what a route needs (its turnouts set and its
   * blocks clear): { value: true | false | null, facts, rest }. `value` is
   * null when it depends on something else; `facts` are the route's facts
   * that decided it; `rest` is what is left to decide it (null when known).
   */
  function onRoute(c, route) {
    const known = (value, fact) => ({ value, facts: [fact], rest: null });
    const open = { value: null, facts: [], rest: c };
    if (!isObject(c)) return open;
    if (c.all || c.any) {
      const isAll = !!c.all;
      const parts = list(c.all || c.any).map((part) => onRoute(part, route));
      // all: one false decides it; any: one true does.
      const decider = parts.filter((p) => p.value === !isAll);
      if (decider.length) return { value: !isAll, facts: decider.flatMap((p) => p.facts), rest: null };
      const left = parts.filter((p) => p.value === null);
      if (!left.length) return { value: isAll, facts: parts.flatMap((p) => p.facts), rest: null };
      return { value: null, facts: [], rest: left.length === 1 ? left[0].rest : { [isAll ? "all" : "any"]: left.map((p) => p.rest) } };
    }
    if (c.not !== undefined) {
      const inner = onRoute(c.not, route);
      return inner.value === null ? { value: null, facts: [], rest: c } : { ...inner, value: !inner.value };
    }
    if (c.board !== undefined) return open;
    if (c.turnout !== undefined && (c.is === "closed" || c.is === "thrown")) {
      const set = list(route?.turnouts).find((t) => t.turnout === c.turnout);
      return set ? known(set.position === c.is, TEXT.route.fact.turnout(set.turnout, set.position)) : open;
    }
    const block = c.block ?? c.sensor;
    // The route needs it clear: occupied is false; clear is true, but clear
    // for a time still depends on how long.
    if (block !== undefined && list(route?.clear).includes(block)) {
      if (c.is === "clear") return c.for ? open : known(true, TEXT.route.fact.clear(block));
      return known(false, TEXT.route.fact.clear(block));
    }
    return open;
  }

  /**
   * What a signal's rule does on each of its routes: [{ to, effect: "always" |
   * "never" | "depends", text }]. "always": it holds the signal back whenever
   * that route is set (for a Stop rule, the signal can never clear that way);
   * "never": it never applies there. `routes` are the builder's for the
   * signal (`look(config).routes[mast]`); `pieces` the plan's, for words.
   */
  function routeEffects(rule, routes, pieces) {
    const kind = rule?.kind;
    if (!TEXT.route.always[kind] || !isObject(rule?.when)) return [];
    const and = (facts) => [...new Set(facts)].join(` ${TEXT.and} `);
    return list(routes).map((route) => {
      const read = onRoute(rule.when, route);
      // Whether the rule holds the signal back: Unless holds it when its condition fails.
      const holds = read.value === null ? null : kind === "stopUnless" ? !read.value : read.value;
      if (holds === true) return { to: route.to, effect: "always", text: TEXT.route.always[kind](route.to, and(read.facts)) };
      if (holds === false) return { to: route.to, effect: "never", text: TEXT.route.never(route.to, and(read.facts)) };
      return { to: route.to, effect: "depends", text: TEXT.route.depends[kind](route.to, sayCondition(read.rest, pieces)) };
    });
  }

  /** What a rule is on: { kind: "mast" | "turnout" | "lamp", name }, or null. */
  function thingOf(rule) {
    const on = isObject(rule?.on) ? rule.on : {};
    const kind = ["mast", "turnout", "lamp"].find((k) => text(on[k]));
    return kind ? { kind, name: on[kind] } : null;
  }

  /** What a rule reads, each once: [{ kind: "block" | "turnout" | "mast" | "switch" | "button", name }]. */
  function readsOf(rule) {
    const out = [];
    const add = (kind, name) => { if (name && !out.some((r) => r.kind === kind && r.name === name)) out.push({ kind, name }); };
    const walk = (c) => {
      if (Array.isArray(c)) return c.forEach(walk);
      if (!isObject(c)) return;
      if (c.board !== undefined) return;
      if (c.block !== undefined || c.sensor !== undefined) add("block", c.block ?? c.sensor);
      else if (c.turnout !== undefined) add("turnout", c.turnout);
      else if (c.mast !== undefined) add("mast", c.mast);
      else if (c.switch !== undefined) add("switch", c.switch);
      else if (c.button !== undefined) add("button", c.button);
      Object.values(c).forEach(walk);
    };
    walk(rule?.when);
    return out;
  }

  /**
   * The conditions the editor offers, for one subject: [{ id, label, make(name, seconds) }].
   * `subject` is { kind, name }.
   */
  // Frozen once the linked boards' kinds are added, below.
  const CHOICES = {
    block: [
      { id: "occupied", make: (n) => ({ block: n, is: "occupied" }) },
      { id: "clear", make: (n) => ({ block: n, is: "clear" }) },
      { id: "occupiedFor", timed: true, make: (n, s) => ({ block: n, is: "occupied", for: `${s}s` }) },
    ],
    turnout: [
      { id: "closed", make: (n) => ({ turnout: n, is: "closed" }) },
      { id: "thrown", make: (n) => ({ turnout: n, is: "thrown" }) },
    ],
    mast: [
      { id: "stop", make: (n) => ({ mast: n, is: "stop" }) },
      { id: "notStop", make: (n) => ({ not: { mast: n, is: "stop" } }) },
      { id: "stopFor", timed: true, make: (n, s) => ({ mast: n, is: "stop", for: `${s}s` }) },
    ],
    switch: [
      { id: "on", make: (n) => ({ switch: n, is: "on" }) },
      { id: "off", make: (n) => ({ switch: n, is: "off" }) },
    ],
    // An MQTT topic piece: to the rules, a switch.
    topic: [
      { id: "on", make: (n) => ({ switch: n, is: "on" }) },
      { id: "off", make: (n) => ({ switch: n, is: "off" }) },
    ],
    button: [{ id: "pressed", timed: true, make: (n, s) => ({ button: n, is: "pressed", within: `${s}s` }) }],
  };

  // A linked board's items, for the editor: kind "remote-<kind>", and a name
  // that carries the board ("<board><SEP><item>"), split again by make.
  const REMOTE_SEP = "\u001f";
  const remoteName = (board, item) => `${board}${REMOTE_SEP}${item}`;
  const splitRemote = (name) => {
    const at = String(name).indexOf(REMOTE_SEP);
    return at < 0 ? ["", String(name)] : [String(name).slice(0, at), String(name).slice(at + 1)];
  };
  // The board goes on the item itself, inside a `not` too.
  const onBoard = (c, board) => (c.not ? { not: onBoard(c.not, board) } : { board, ...c });
  const REMOTE = Object.freeze({ "remote-block": "block", "remote-sensor": "sensor", "remote-turnout": "turnout", "remote-mast": "mast" });
  for (const [kind, local] of Object.entries(REMOTE)) {
    // A linked sensor is read by its own name; it has a block's choices.
    const from = CHOICES[local === "sensor" ? "block" : local];
    const rename = (c) => (local === "sensor" && c.block !== undefined ? (({ block, ...rest }) => ({ sensor: block, ...rest }))(c) : c);
    CHOICES[kind] = from.map((c) => ({ ...c, make: (name, s) => { const [board, item] = splitRemote(name); return onBoard(rename(c.make(item, s)), board); } }));
  }

  Object.freeze(CHOICES);

  /** A condition's subject, choice and seconds, for the editor: { kind, name, id, seconds }, or null. */
  function readCondition(c, pieces) {
    if (!isObject(c)) return null;
    const seconds = (t) => {
      const m = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(String(t || ""));
      return m ? parseFloat(m[1]) / (m[2] === "ms" ? 1000 : 1) : 30;
    };
    // On a linked board: the same choices, under its own kind and name.
    const inner = c.not && isObject(c.not) ? c.not : c;
    if (inner.board !== undefined) {
      const local = readCondition(c.not ? { not: { ...inner, board: undefined } } : { ...c, board: undefined }, pieces);
      if (!local || !["block", "turnout", "mast"].includes(local.kind)) return null;
      const kind = local.kind === "block" && inner.sensor !== undefined ? "remote-sensor" : `remote-${local.kind}`;
      return { ...local, kind, name: remoteName(inner.board, local.name) };
    }
    if (c.not && isObject(c.not) && c.not.mast !== undefined) return { kind: "mast", name: c.not.mast, id: "notStop", seconds: 30 };
    if (c.block !== undefined || c.sensor !== undefined) return { kind: "block", name: c.block ?? c.sensor, id: c.for ? "occupiedFor" : c.is === "clear" ? "clear" : "occupied", seconds: seconds(c.for) };
    if (c.turnout !== undefined) return { kind: "turnout", name: c.turnout, id: c.is === "thrown" ? "thrown" : "closed", seconds: 30 };
    if (c.mast !== undefined) return { kind: "mast", name: c.mast, id: c.for ? "stopFor" : "stop", seconds: seconds(c.for) };
    if (c.switch !== undefined) return { kind: topicPiece(pieces, c.switch) ? "topic" : "switch", name: c.switch, id: c.is === "off" ? "off" : "on", seconds: 30 };
    if (c.button !== undefined) return { kind: "button", name: c.button, id: "pressed", seconds: seconds(c.within) };
    return null;
  }

  /** A rule's conditions, one by one, and how they join: { join: "all" | "any", parts }. */
  function partsOf(when) {
    if (isObject(when) && (when.all || when.any)) return { join: when.any ? "any" : "all", parts: list(when.all || when.any) };
    return { join: "all", parts: isObject(when) ? [when] : [] };
  }

  /**
   * A rule as the editor's form holds it: { kind, join, parts: [{ kind,
   * name, choice, seconds }] }, or null when a condition is one the form
   * cannot show (a nested and/or, say), so the rule can only be removed.
   */
  function draftOf(rule, pieces) {
    if (!isObject(rule) || !isObject(rule.when)) return null;
    const { join, parts } = partsOf(rule.when);
    const read = parts.map((c) => readCondition(c, pieces));
    if (!read.length || read.some((r) => !r || !CHOICES[r.kind]?.some((c) => c.id === r.id))) return null;
    return { kind: rule.kind, join, parts: read.map((r) => ({ kind: r.kind, name: r.name, choice: r.id, seconds: r.seconds })) };
  }

  /** The `when` for some conditions joined one way. */
  function joinParts(join, parts) {
    const kept = parts.filter(isObject);
    if (kept.length === 1) return kept[0];
    return { [join]: kept };
  }

  // ===== The examples ========================================================

  const freeName = (used, name) => {
    let candidate = name;
    let n = 2;
    while (used.has(candidate)) candidate = `${name} ${n++}`;
    return candidate;
  };
  const usedNames = (config) => new Set([
    ...list(config?.logic?.plan?.pieces).map((p) => p?.name),
    ...list(config?.blocks).map((b) => b?.name),
    ...list(config?.points).map((p) => p?.name),
    ...list(config?.signals?.masts).map((m) => m?.name),
  ].filter(Boolean));

  /**
   * Hold a signal until a button is pressed: a button beside it, and on the
   * signal, Keep at Stop unless the button was pressed in the last 30 seconds.
   * Returns { pieces, rules } to add.
   */
  function exampleHold(config, mast, at) {
    const button = freeName(usedNames(config), TEXT.examples.holdButton(mast));
    return {
      pieces: [{ kind: "button", name: button, at }],
      rules: [{ on: { mast }, kind: "stopUnless", when: { button, is: "pressed", within: "30s" } }],
    };
  }

  /**
   * Hand a turnout to a local panel: a switch and a lamp; on each signal whose
   * route crosses the turnout, Keep at Stop while the switch is on; on the
   * turnout, Only its own buttons move it while the switch is on and those
   * signals have shown Stop for 30 seconds; on the lamp, Light while that
   * holds, and Flash while the switch is off and the turnout is thrown.
   * `signals` are the masts whose routes cross the turnout.
   */
  function exampleLocalPanel(config, turnout, signals, at) {
    const used = usedNames(config);
    const sw = freeName(used, TEXT.examples.localSwitch(turnout));
    used.add(sw);
    const lamp = freeName(used, TEXT.examples.localLamp(turnout));
    const on = { switch: sw, is: "on" };
    const held = joinParts("all", [on, ...signals.map((mast) => ({ mast, is: "stop", for: "30s" }))]);
    return {
      pieces: [{ kind: "switch", name: sw, at, on: "Local" }, { kind: "lamp", name: lamp, at: [at[0], at[1] + 1] }],
      rules: [
        ...signals.map((mast) => ({ on: { mast }, kind: "stopWhile", when: on })),
        { on: { turnout }, kind: "ownButtonsWhile", when: held },
        { on: { lamp }, kind: "lightWhile", when: held },
        { on: { lamp }, kind: "flashWhile", when: { all: [{ switch: sw, is: "off" }, { turnout, is: "thrown" }] } },
      ],
    };
  }

  /**
   * Let one line go first at a crossing: on each signal of the other line,
   * Keep at Stop while a train waits on the first line (the block behind
   * each of the first line's signals is occupied).
   */
  function exampleFirst(firstBlocks, otherSignals) {
    const waits = joinParts("any", firstBlocks.map((block) => ({ block, is: "occupied" })));
    return { pieces: [], rules: otherSignals.map((mast) => ({ on: { mast }, kind: "stopWhile", when: waits })) };
  }

  global.EsphomeMrLogicUiOwn = { TEXT, ON, CHOICES, sayCondition, sentence, meaning, remoteName, splitRemote, onRoute, routeEffects, thingOf, readsOf, readCondition, partsOf, joinParts, draftOf, exampleHold, exampleLocalPanel, exampleFirst };

  if (global.EsphomeMrLogicUi) {
    // Its words are linted with the page's; the page itself is logic-ui-plan.js.
    global.EsphomeMrLogicUi.registerPart({ id: "logic-own", order: 34, modes: [], text: TEXT, render: () => {} });
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
