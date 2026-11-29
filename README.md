# ESPHome for Model Railroading

ESP32 boards for a model railroad: block detection and point control, talking to JMRI/CATS over MQTT.

A board watches the track and throws points. JMRI (with CATS doing the signalling logic) is the brain. The boards and JMRI meet on MQTT.

## How it fits together

![On the layout, one ESP32 reads detectors, drives point servos, and lights signal heads. It uses Wi-Fi MQTT to Mosquitto, JMRI, and CATS on the layout computer.](_img/architecture.svg)

The layout computer runs Mosquitto and JMRI. CATS writes the signalling into JMRI’s tables, and those tables are the MQTT topics. Each ESP joins the 2.4 GHz Wi-Fi and uses the computer’s LAN address, never `localhost`. The point servos take a separate 5V supply. Signal masts are in the configurator: each mast is its own WS2812B strip, or one GPIO or PCA9685 channel per lamp, painted from the JMRI aspect string. The earlier WLED setup in the advanced samples is obsolete.

![A block publishes ACTIVE to Mosquitto and JMRI. A turnout command comes back as THROWN, and the ESP confirms it on the turnout's Thrown sensor.](_img/mqtt-flow.svg)

A block publishes `ACTIVE` or `INACTIVE`. Leaving the block publishes `INACTIVE`. A point listens for `CLOSED` or `THROWN`, moves the servo, then reports where it is on a sensor beside it, `trains/track/sensor/<turnout>/Thrown`: `ACTIVE` when thrown, `INACTIVE` when closed. JMRI uses that sensor as the turnout's feedback (One Sensor), so the panel icon shows where the point really is, fascia buttons included. Tick **Remote lock** on a point and it also listens on `<topic>/Lock` for `LOCKED` or `UNLOCKED`. While locked, fascia buttons and closed/thrown commands do nothing, until an `UNLOCKED` message. The board reports the lock as a sensor, `trains/track/sensor/<turnout>/Locked`. You choose whether that lock starts locked or unlocked. The board stores the thrown position itself. A reboot moves the servo back. Several servos on one board each wait a fraction of a second, picked at random, so they do not all start together. Mosquitto keeps the Thrown message. Nothing stored yet means normal, and the board publishes `INACTIVE`. The topics in the diagram are the My First Board examples. Yours are whatever you put in the configurator. Since JMRI 5.1.2 the `trains/` prefix is often blank, so check Preferences before copying one.

## What you’ll need

**Hardware.** Everything except transformers I source from AliExpress.

![Parts](_img/Parts.jpg)

- ESP32 with a CP2102 USB chip: https://www.aliexpress.com/item/1005004337178335.html
- PCA9685 16-channel PWM board (up to two per ESP, 16 servos each)
- Optional: MCP23017 I2C expander, for 16 more sensor pins when the ESP runs out
- Servo Leads (the ones used in model aircraft - get a few different lengths)
- Two power supplies: one for the ESP (about 6.5V into the board’s regulator) and a separate 5V supply for the servos. Keep both off the DCC bus so a track short doesn’t move points or signals.

**On the computer**

- Windows 10/11, a Mac, or Linux (Raspberry Pi OS, Debian, Ubuntu, Fedora, openSUSE, or Arch)
- ESPHome Device Builder, Mosquitto, and MQTTX, from the install script below
- 2.4 GHz Wi-Fi with DHCP (these boards cannot use 5 GHz)
- Chrome, Edge, or Chromium for the first USB flash (Raspberry Pi OS includes Chromium)

## Start here

### 1. Install ESPHome, Mosquitto, and MQTTX

The script asks install or uninstall. Install opens the ESPHome dashboard and MQTTX when it finishes, then offers to open the Board Configurator in your browser. In MQTTX connect to `127.0.0.1` port `1883` (no username) to watch Mosquitto traffic.

Mac — Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/aaron9589/esphome-for-model-railroading/main/scripts/install-mac.sh -o /tmp/esphome-mr-setup.sh && bash /tmp/esphome-mr-setup.sh
```

Windows — PowerShell. You do not need to start it as administrator. The script asks for that itself. Paste all four lines:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned -Force
$setup = "$env:TEMP\esphome-mr-setup.ps1"
irm https://raw.githubusercontent.com/aaron9589/esphome-for-model-railroading/main/scripts/install-windows.ps1 -OutFile $setup
Unblock-File $setup; Start-Process powershell -Verb RunAs -Wait -ArgumentList "-NoProfile -ExecutionPolicy RemoteSigned -File `"$setup`""
```

The first line lets your account run local scripts (needed on many Windows PCs). If Windows Security says the setup file is a trojan, that is a known false alarm on this installer — open **Protection history**, choose **Allow** / **Restore**, then paste the block again.

Linux — a terminal on Raspberry Pi OS, Debian, Ubuntu, Fedora, openSUSE, or Arch. On a Pi-SPROG, run it on the Pi. JMRI and the SPROG serial port stay as they are. 64-bit only. From the desktop it opens the apps; over SSH it prints the addresses.

```bash
curl -fsSL https://raw.githubusercontent.com/aaron9589/esphome-for-model-railroading/main/scripts/install-linux.sh -o /tmp/esphome-mr-setup.sh && bash /tmp/esphome-mr-setup.sh
```

Type `1` to install. If something fails later, see **If Something Fails** in [first-board-setup-guide.md](docs/first-board-setup-guide.md).

### 2. Build `board.yaml`

**[Open the Board Configurator](https://aaron9589.github.io/esphome-for-model-railroading/)**

Click **My first board**, fill in Wi-Fi, add the blocks and points you actually have, then download the file. The MQTT broker field is already `layout-mqtt.local`, the name the install script publishes. If another computer already has that name, the script leaves it alone. `ping layout-mqtt.local` checks the computer that answers. Paste it into ESPHome. Don’t edit the YAML by hand — import the same file back into the configurator when you want to change something. The file contains your Wi-Fi password, so don’t commit it.

### 3. Flash it

[Flash the downloaded file](docs/first-board-setup-guide.md) by USB the first time. Later changes install over Wi-Fi.

### 4. Check it in JMRI

[Check it in JMRI](docs/jmri-mqtt-verification-guide.md) once a train and a turnout move.

## After the first board

Wiring, detector tuning, how points remember their positions, and the layout this was built for are in [How the boards work](docs/README.md).

| If you want… | Go here |
|---|---|
| The detector schematic and how to tune a block | [How the boards work](docs/README.md) |
| Flash and MQTT smoke test | [first-board-setup-guide.md](docs/first-board-setup-guide.md) |
| Field Logic or MSS Logic | [field-logic-guide.md](docs/field-logic-guide.md), [mss-logic-guide.md](docs/mss-logic-guide.md) |
| Every guide and spec | [docs index](docs/README.md) |
| Advanced layout patterns (not Configurator YAML) | [advanced-samples/](advanced-samples/) |

## Logic page

The configurator's **Logic** page lets a board work out its own signals, so they keep working when JMRI is closed. It is on the `feature/logic` branch and reaches the live configurator when that branch merges to `main`. Until then, run the configurator from the branch (`configurator/index.html`). It has two modes:

- **Field Logic**: you draw your track, cut it into blocks and stand signals on it, and the board keeps trains apart from the drawing. Your own buttons, switches, lamps and rules go on top. Pick it when you want control of how signals and locks behave. Guide: [field-logic-guide.md](docs/field-logic-guide.md).
- **MSS Logic**: you build a module from the three standard MSS boards (Crossover, Cascade and Complex cascade) by dragging them into place, and the board signals it like an MSS module, with no rules to write. Pick it for modules that pair at a meet. Guide: [mss-logic-guide.md](docs/mss-logic-guide.md).

Do the first board first. Read the Field Logic guide before the MSS one. The MSS guide leans on it.

Signal masts are in the configurator, on the same board as the blocks and points. Staff tokens, bell codes, end-of-block pulses, and hand throws are in [advanced-samples](advanced-samples/README.md).

![End-of-block sensors, ground throws, bell codes, and a staff machine talk MQTT to Mosquitto, JMRI, and CATS.](_img/advanced-overview.svg)

Open an issue if you get stuck. I’ll help where I can.
