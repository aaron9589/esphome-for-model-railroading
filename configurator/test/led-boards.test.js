// LED boards: PCA9685 boards that light signal lamps on masts with individual
// LEDs, at 1 kHz, sharing I2C pins by address; and Common anode masts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadModules, test } from "./harness.js";

const {
  generateYaml,
  i2cBuses,
  lampPlace,
  lampValue,
  ledChannelChoices,
  myFirstBoardPreset,
  normalizeConfig,
  parseConfigFromYaml,
  setLampValue,
  validateConfig,
} = loadModules("generator.js", "logic-yaml.js").EsphomeMr;

// Write the YAML each test builds here, for `esphome config` by hand:
// ESPHOME_YAML_OUT=/some/dir npm test
const yamlOut = process.env.ESPHOME_YAML_OUT;
if (yamlOut) fs.mkdirSync(yamlOut, { recursive: true });

// The preset board: one turnout on PCA9685 1 (GPIO21/GPIO22), a sensor on GPIO14.
function board(extra = {}) {
  const config = myFirstBoardPreset();
  config.board.wifiSsid = "layout-wifi";
  config.board.wifiPassword = "not-a-real-password";
  config.board.apPassword = "GoldenFixtureHotspot";
  config.board.apiKey = "Z29sZGVuLWZpeHR1cmUta2V5LW5vdC1hLXNlY3JldCE=";
  return Object.assign(config, extra);
}

// A three-lamp mast with individual LEDs, its lamps at `places` (top first).
function mast(name, places, extra = {}) {
  const lamps = places.map((place, i) => {
    const lamp = { name: ["Red", "Yellow", "Green"][i], count: 1, pin: "" };
    setLampValue(lamp, place);
    return lamp;
  });
  return {
    name,
    topic: `trains/track/signalmast/${name}`,
    mode: "gpio",
    lamps,
    aspects: [
      { label: "Stop", states: ["Stop"], lamps: lamps.map((_, i) => ({ color: i === 0 ? "red" : "off", mode: "steady" })) },
      { label: "Clear", states: ["Clear"], lamps: lamps.map((_, i) => ({ color: i === 2 ? "green" : "off", mode: "steady" })) },
    ],
    ...extra,
  };
}

function yamlFor(config, name) {
  const yaml = generateYaml(normalizeConfig(config));
  if (yamlOut) fs.writeFileSync(path.join(yamlOut, `led-boards-${name}.yaml`), yaml);
  return yaml;
}

function errorsOf(config) {
  return [...validateConfig(normalizeConfig(config)).errors];
}

test("a lamp's place: an ESP pin, or an LED board and channel", () => {
  const lamp = { name: "Red", pin: "GPIO25" };
  assert.equal(lampValue(lamp), "GPIO25");
  setLampValue(lamp, "led:1:7");
  assert.deepEqual(lamp, { name: "Red", pin: "", ledBoard: 1, channel: 7 });
  assert.equal(lampValue(lamp), "led:1:7");
  assert.equal(lampPlace(lamp), "LED board 2, channel 7");
  setLampValue(lamp, "gpio26");
  assert.deepEqual(lamp, { name: "Red", pin: "GPIO26" });
});

test("channel choices leave out channels other lamps use, but keep the lamp's own", () => {
  const config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }] });
  config.signals.masts = [mast("Up Home", ["led:0:0", "led:0:1", "GPIO25"])];
  const free = ledChannelChoices(config).map((choice) => choice.value);
  assert.equal(free.length, 14);
  assert.equal(free[0], "led:0:2");
  assert.ok(ledChannelChoices(config, "led:0:1").some((choice) => choice.value === "led:0:1"));
});

test("an LED board on the turnout board's pins: one bus, each board named, lamps at 1 kHz", () => {
  const config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }] });
  config.signals.masts = [mast("Up Home", ["led:0:0", "led:0:1", "led:0:2"])];
  assert.deepEqual(errorsOf(config), []);
  const buses = i2cBuses(normalizeConfig(config));
  assert.equal(buses.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify([buses[0].pca, buses[0].leds])), [0, [0]]);
  const yaml = yamlFor(config, "shared");
  assert.match(yaml, /^i2c:\n  sda: GPIO21\n  scl: GPIO22\n  scan: true\n\npca9685:\n  - id: pca9685_1\n    frequency: 50Hz\n  - id: led_pca9685_1\n    address: 0x41\n    frequency: 1000Hz\n\n/m);
  // The turnout names its board now there are two.
  assert.match(yaml, / {2}- platform: pca9685\n {4}id: kiama_up_loop_output\n {4}pca9685_id: pca9685_1\n {4}channel: 0\n/);
  assert.match(yaml, / {2}- platform: pca9685\n {4}id: up_home_lamp_2_output\n {4}pca9685_id: led_pca9685_1\n {4}channel: 2\n/);
  assert.doesNotMatch(yaml, /inverted: true\n.*\n.*up_home_lamp/);
  // The lamp lights as an individual-LED lamp does.
  assert.match(yaml, / {2}- platform: monochromatic\n {4}output: up_home_lamp_0_output\n/);
});

test("an LED board alone: its own bus at its address", () => {
  const config = board({ points: [], ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x40" }] });
  config.signals.masts = [mast("Up Home", ["led:0:0", "led:0:1", "led:0:2"])];
  assert.deepEqual(errorsOf(config), []);
  const yaml = yamlFor(config, "alone");
  assert.match(yaml, /^pca9685:\n  - id: led_pca9685_1\n    address: 0x40\n    frequency: 1000Hz\n\n/m);
  assert.doesNotMatch(yaml, /frequency: 50Hz/);
});

test("LED boards on pins of their own: a second bus, both boards on it", () => {
  const config = board({ ledBoards: [{ sda: "GPIO32", scl: "GPIO33", address: "0x40" }, { sda: "GPIO32", scl: "GPIO33", address: "0x41" }] });
  config.signals.masts = [mast("Up Home", ["led:0:0", "led:1:15", "GPIO25"])];
  assert.deepEqual(errorsOf(config), []);
  const yaml = yamlFor(config, "two-buses");
  assert.match(yaml, /^pca9685:\n  - id: pca9685_1\n    i2c_id: i2c_1\n    frequency: 50Hz\n  - id: led_pca9685_1\n    i2c_id: i2c_2\n    address: 0x40\n    frequency: 1000Hz\n  - id: led_pca9685_2\n    i2c_id: i2c_2\n    address: 0x41\n    frequency: 1000Hz\n\n/m);
  assert.match(yaml, /pca9685_id: led_pca9685_2\n {4}channel: 15\n/);
  assert.match(yaml, / {2}- platform: ledc\n {4}id: up_home_lamp_2_output\n {4}pin: GPIO25\n/);
});

test("Common anode inverts every lamp's output, on a board or an ESP pin", () => {
  const config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }] });
  config.signals.masts = [
    mast("Up Home", ["led:0:0", "GPIO25", "GPIO26"], { commonAnode: true }),
    mast("Down Home", ["GPIO27", "GPIO32", "GPIO33"]),
  ];
  assert.deepEqual(errorsOf(config), []);
  const yaml = yamlFor(config, "common-anode");
  assert.match(yaml, /id: up_home_lamp_0_output\n {4}pca9685_id: led_pca9685_1\n {4}channel: 0\n {4}inverted: true\n/);
  assert.match(yaml, /id: up_home_lamp_1_output\n {4}pin: GPIO25\n {4}frequency: 1000Hz\n {4}inverted: true\n/);
  assert.match(yaml, /id: down_home_lamp_0_output\n {4}pin: GPIO27\n {4}frequency: 1000Hz\n {2}- /);
});

test("the file keeps LED boards, lamp channels and Common anode, and only when used", () => {
  const config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }] });
  config.signals.masts = [mast("Up Home", ["led:0:3", "GPIO25", "GPIO26"], { commonAnode: true })];
  const restored = normalizeConfig(parseConfigFromYaml(yamlFor(config, "round-trip")));
  assert.deepEqual(JSON.parse(JSON.stringify(restored.ledBoards)), [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }]);
  const lamps = restored.signals.masts[0].lamps;
  assert.equal(lampValue(lamps[0]), "led:0:3");
  assert.equal(lampValue(lamps[1]), "GPIO25");
  assert.equal(restored.signals.masts[0].commonAnode, true);

  const plain = board();
  plain.signals.masts = [mast("Up Home", ["GPIO25", "GPIO26", "GPIO27"])];
  const blob = generateYaml(normalizeConfig(plain)).split("\n")[1];
  assert.doesNotMatch(blob, /ledBoards|ledBoard|commonAnode/);
});

test("problems: addresses, channels, a missing board, and too many buses", () => {
  const lampsOn = (...places) => [mast("Up Home", places)];
  // 0x40 on the turnout board's pins.
  let config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x40" }] });
  config.signals.masts = lampsOn("led:0:0", "led:0:1", "led:0:2");
  assert.deepEqual(errorsOf(config), ["PCA9685 1 and LED board 1 are both at 0x40 on the I2C bus on GPIO21 and GPIO22. Set LED board 1's address links to another address."]);

  config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }, { sda: "GPIO21", scl: "GPIO22", address: "0x41" }] });
  config.signals.masts = lampsOn("led:0:0", "led:1:0", "led:0:2");
  assert.deepEqual(errorsOf(config), ["LED board 1 and LED board 2 are both at 0x41 on the I2C bus on GPIO21 and GPIO22. Set LED board 2's address links to another address."]);

  config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x48" }] });
  config.signals.masts = lampsOn("led:0:0", "led:0:1", "led:0:2");
  assert.deepEqual(errorsOf(config), ["LED board 1 address 0x48 is not 0x40 to 0x47. The A0-A2 links on the board set it."]);

  config = board({ ledBoards: [{ sda: "GPIO21", scl: "GPIO22", address: "0x41" }] });
  config.signals.masts = lampsOn("led:0:4", "led:0:4", "led:1:0");
  assert.deepEqual(errorsOf(config), [
    'LED board 1 channel 4 is used by "Up Home Red" and "Up Home Yellow". Each channel lights one lamp.',
    'Mast "Up Home" lamp "Green" is on LED board 2, which is not on the Signal Masts page. Pick another pin or channel.',
  ]);

  // Turnouts on GPIO21/22, LED boards on two more pairs: three buses.
  config = board({ ledBoards: [{ sda: "GPIO32", scl: "GPIO33", address: "0x40" }, { sda: "GPIO25", scl: "GPIO26", address: "0x40" }] });
  config.signals.masts = lampsOn("led:0:0", "led:1:0", "led:0:2");
  assert.deepEqual(errorsOf(config), ["An ESP32 has 2 I2C buses, and this board needs 3. Put LED boards and expanders on the same SDA and SCL pins as a PCA9685 board, each at its own address."]);
});

if (!process.exitCode) console.log("\nAll LED board tests passed.");
