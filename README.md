# Gorino Robot Battle

Two players, two Gorino M3.2 robots, two phones. Each player steers their robot like a
video game while watching through the robot's camera. **Knock the other robot over to win
the round.** Best of 3.

```
 Red phone ──┐                          ┌──> Red robot's Web Console
             ├──> game server (laptop) ─┤
Blue phone ──┘          │               └──> Blue robot's Web Console
                        └──> scoreboard on a big screen
```

![The phone controller and the scoreboard](screenshots/ui-overview.png)

**Testing or fixing this? Start with [HANDOFF.md](HANDOFF.md).** Wondering whether the robots can really
knock each other over? See [PHYSICS.md](PHYSICS.md).

The game runs on a laptop. Each phone opens the robot's **real Onboard Web Console** through
the game server, with a game screen drawn on top. The game screen presses the Console's own
buttons and sliders, so every safety check in the Console and the robot still applies.
Nothing on the robots is changed or reinstalled.

---

## 1. Try it right now with pretend robots (no hardware)

You need [Node.js](https://nodejs.org) 18 or newer. It works on a Mac. Get this repo
(**Code → Download ZIP**, or `git clone https://github.com/sebemkho-spec/robot-hack`), open a
terminal in its folder, and run:

```sh
node demo.mjs
```

It starts two pretend robots plus the game server, and prints three addresses:

| Open this | On |
| --- | --- |
| `http://<laptop>:8080` | the big screen (scoreboard and referee buttons) |
| `http://<laptop>:8081` | the Red player's phone |
| `http://<laptop>:8082` | the Blue player's phone |

On a laptop you can use the keyboard instead of a phone: **W A S D** to move and turn, **Q E**
to step sideways, **C** to charge, **Space** to stop. To knock a pretend robot over, open
`http://127.0.0.1:9001/mock` (Red) or `http://127.0.0.1:9002/mock` (Blue).

## 2. Test in the MuJoCo simulator first

MuJoCo is a physics simulator: a pretend Gorino in a computer world. It runs the **same**
robot software and Web Console as the real robot. If the game works here, the only new
things on the real robot are the camera, the Wi-Fi and real falls.

**You need**
- A **Linux x86-64** computer, ideally Ubuntu 24.04 (it comes with Python 3.12). A Mac can't
  run the simulator.
- Python 3.12 with its shared library, and Node.js 18+:
  `sudo apt install python3.12-venv python3.12-dev nodejs` (check with `node --version`).
- The simulator package from the organizers: `mujoco-runtime.tar.gz` and its `SHA256SUMS`.

**Install it.** Put both files in one folder and open a terminal there:

```sh
awk '$2 == "mujoco-runtime.tar.gz"' SHA256SUMS | sha256sum --check --strict
sudo mkdir -p /opt/onboard && sudo chown "$USER" /opt/onboard
tar -xzf mujoco-runtime.tar.gz -C /opt/onboard
cd /opt/onboard/onboard-simulation
sha256sum --check --strict SHA256SUMS
python3.12 -m venv .venv
PIP_CONFIG_FILE=/dev/null .venv/bin/python -m pip --isolated install --no-index --find-links wheelhouse \
  --only-binary=:all: --require-hashes -r simulation/mujoco/requirements-linux-x86_64-cp312.txt
install -d -m 0711 runtime
```

**Start it.** Keep this terminal open. Ctrl+C stops the simulator.

```sh
cd /opt/onboard/onboard-simulation
.venv/bin/python simulation/launch.py --profile "$PWD/profile.json"
```

If `profile.json` has a `"services"` section, start it as root instead:
`sudo -- "$PWD/.venv/bin/python" "$PWD/simulation/launch.py" --profile "$PWD/profile.json"`

Wait for `Onboard simulation ready`, and note the `Console origin` line,
for example `http://127.0.0.1:41234`.

**Check the robot by hand (5 minutes).** Open the Console origin in a browser on the Linux
PC. You should see the 3D robot.
1. In **Skills**, pick **Bipedal Walk** and press **Run skill**.
2. When the **Walk speed** sliders appear, press ↑ ← → and watch it walk.
3. **X** stops it.
4. **Cancel skill** puts it back on its stand.

If no sliders appear, this profile has no hand-driven walk. If the organizers gave you more
than one profile file, try each one, or ask them for a profile with `manual_walk`.

**Connect the game.** The simulator's Console only accepts connections from its own PC, so
run the game server on that same PC, in a second terminal:

```sh
node server.mjs --red http://127.0.0.1:41234
```

Open `http://localhost:8080` for the scoreboard. On a phone on the same Wi-Fi, open
`http://<linux-pc-ip>:8081`. If the phone can't load it, open the ports with
`sudo ufw allow 8080:8082/tcp`. Keep the Console tab open on the PC to watch the 3D robot
while the phone drives, but don't press its buttons: the phone owns the run.

**Test checklist**

| # | Do this | It passes if |
| --- | --- | --- |
| 1 | Phone: **READY · Bipedal Walk** | The sticks appear and the 3D robot stands on its own |
| 2 | Left stick up, then left and right | The robot walks forward and turns the right way |
| 3 | Right stick | The robot steps sideways (or that stick is hidden) |
| 4 | Push a stick and hold **STOP** | The robot stops |
| 5 | Walk around and watch the tilt number on the scoreboard | It moves. Note the biggest number: it should stay well below 55 |
| 6 | Restart the server with `--ko-degrees 5`, press **Start round**, walk hard | The game calls K.O. within a second (try 3 if nothing happens) |
| 7 | ☰ → **Cancel the robot's run** | The robot goes back on its stand, and READY works again |
| 8 | Lock the phone while walking | The robot stops |
| 9 | Tap **CHARGE** | The robot goes full speed ahead for 1.5 s, then stops by itself |
| 10 | Drive around | Feel how long the robot takes to react, and practise with that delay |

**What the simulator can't test**
- Two robots touching: each simulator run has only one robot, so the real battle needs real robots.
- The camera: the simulator usually has no robot camera, so the phone says "No camera".
- Real falls: you can't push the simulated robot, so test K.O. with `--ko-degrees` (test 6).
- Wi-Fi and HTTPS to the real robots.

**Then move to the real robots in small steps:**
1. Run the Step 1 check (section 3) on each robot.
2. Take one robot, on mats, at slow speed. Test STOP and the phone-lock stop first.
3. Check the camera.
4. Bring in both robots and try gentle pushes.
5. Only then play at full speed.

### No Linux PC? Use Google Colab

`colab/gorino_sim_colab.ipynb` runs the simulator and the game on a Colab computer.
1. Open [colab.research.google.com](https://colab.research.google.com), choose **File → Upload
   notebook**, and pick `colab/gorino_sim_colab.ipynb`.
2. By default (`USE_DRIVE = False`), it downloads the official `m3-linux-v0.2.1` `mujoco-runtime.tar.gz`
   directly from `mimicverse/onboard` GitHub Releases (no Google Drive upload needed). To use a
   custom organizer package instead, set `USE_DRIVE = True` and put `mujoco-runtime.tar.gz` in
   `My Drive/gorino`.
3. Run cells 1–7 from top to bottom. The game server runs on ports `18080–18082` (Colab uses
   `8080` internally). Click the links that cell 7 prints in Chrome and drive with the keyboard.
   *(In Safari or browsers that block Colab's new-tab port proxy, use `output.serve_kernel_port_as_iframe(18080)`
   for the scoreboard; embedding the controller iframe requires stripping `frame-ancestors` from the
   Console CSP in Colab.)*

Limits on Colab:
- **No phones.** Colab's links only open in your own signed-in browser.
- **Sessions can stop.** Free sessions used mainly through a web page may be stopped without
  warning, and every session ends after at most 12 hours.
- **It may be slow.** Colab's small CPUs can make the robot react more slowly than on a real PC.

To try the notebook before you have the simulator package, set `USE_PRETEND_ROBOTS = True`.

## 3. Play with the real robots

**What you need**
- A laptop with Node.js 18+, on the same Wi-Fi as both robots and both phones.
- Each robot's Web Console running, and its address, e.g. `https://192.168.1.50` or `http://192.168.1.50:8000`
  (see the Onboard [board launch guide](https://github.com/mimicverse/onboard/blob/main/docs/assembly.md#run-the-board-web-console)).

**Step 1: check each robot's Console first** (on a laptop browser, without the game).
Open the Console address. In **Skills**, pick a walk and press **Run skill**. You should
see the **Walk speed** sliders. If they don't appear, that robot's profile has no hand-driven
walk (`manual_walk`), and the game can't steer it. Ask the organizers for a profile that
has one. Press **Cancel skill** when you're done.

**Step 2: start the game server**

```sh
node server.mjs --red http://192.168.1.50:8000 --blue http://192.168.1.51:8000
```

Or copy `config.example.json` to `config.json`, edit it, and run `node server.mjs --config config.json`.

**Step 3: open the screens**
- Big screen: the scoreboard address the server prints.
- Each player's phone: their own address (Red is `:8081`, Blue is `:8082`).
  Turn the phone sideways.

**Step 4: get ready.** Every skill on this robot starts with its motors off and ends with
them off. So hold each robot still in its starting pose (or put it on its stand), then tap
**READY · Bipedal Walk** on the phone. The motors switch on, the robot starts walking in
place, and you can let go. For a four-legged fight, start the robot in its four-legged pose
and tap **READY · Quadrupedal Walk** (see "Stance" below). Players can drive around freely to
line up.

**Step 5: fight.** The referee presses **Start round** on the big screen. Controls lock for
the 3-2-1 countdown, then unlock at **FIGHT!** When a robot tips over, the round ends
automatically and the phones show **YOU WIN!** or **K.O.** The fallen robot's motors switch
off. Hold it in its starting pose again, tap READY, and start the next round.

## Controls

| Phone | Keyboard | Does |
| --- | --- | --- |
| Left stick up / down | W / S | walk forward / back |
| Left stick left / right | A / D | turn |
| Right stick | Q / E | step sideways (hidden if this walk can't) |
| **CHARGE** | C | full speed straight ahead for 1.5 s (still steerable), then a 6 s cooldown |
| **STOP** (hold) | Space | stop right now, even if a stick is pushed (also cancels a charge) |
| ☰ → Show full Console | | the robot's normal Console, for fixing problems |
| ☰ → Cancel the robot's run | | ends walk mode |

Speeds always stay inside the limits installed on the robot. A full stick push means the
fastest speed that robot's profile allows.

## How knock-outs work

The game reads the robot's body tilt from the Console's **Body XYZ** gravity reading. At
**FIGHT!** it remembers how each robot is standing. If a robot then tips more than **55°**
from that for **0.6 s**, it is down. Measuring from the fight-start pose means two-legged
and four-legged stances both work.

**Stance.** The phone only offers **Change stance** between rounds, because the switch tips the
body about as much as a fall. Changing stance may not chain smoothly into a four-legged walk:
every run ends with the motors off, and in the simulator ending a run puts the robot back on
its two-legged stand. The reliable way to fight on all fours is to start the robot in its
four-legged pose (or use the organizers' four-legged simulator profile) and tap
**READY · Quadrupedal Walk**.

If the scoreboard says **"no body sensor on this Console"**, that robot's Console isn't
showing body readings. On the board this needs `body_feedback: true` on the Console's
Control observation socket. Until then, the referee uses **Call K.O.**

## Settings (`config.json`)

| Setting | Default | Meaning |
| --- | --- | --- |
| `game.koTiltDegrees` | 55 | how far a robot must tip to be knocked out (or use `--ko-degrees`) |
| `game.koHoldMs` | 600 | how long it must stay tipped |
| `game.roundSeconds` | 90 | round time limit (0 = none). Time up = draw |
| `game.winsNeeded` | 2 | rounds needed to win the match |
| `game.countdownSeconds` | 3 | length of the countdown |
| `players.<team>.console` | | the robot's Web Console address |
| `players.<team>.consoleOrigin` | same as `console` | set this only if the Console was started with `--public-origin` |
| `tls.caFile` | | certificate file, if the robot's Console uses HTTPS with your own certificate |

## Safety

- **Ask the organizers before knocking robots over.** Falls can damage a robot.
  Use a soft floor or mats, keep speeds low at first, and have a person beside each robot.
- **STOP** sends zero speed right away. The Console's own **Cancel skill** is in the ☰ menu.
- **If a phone locks, switches apps or loses Wi-Fi, that robot stops.** This is the Console's
  own safety rule. Turn off auto-lock on the phones while playing.
- The game never bypasses the Console. Robot Control still enforces speed limits,
  protective stops and torque-off after a fall.

## Troubleshooting

| You see | Fix |
| --- | --- |
| "Can't reach the Red robot" | Check the address you gave `--red`, and that the robot's Console is running. |
| Controls never appear after READY | Read the yellow message. Usually the robot isn't in the right pose for that walk, or a previous run needs **Finish current run**. Open ☰ → Show full Console for details. |
| "The request must come from this console." | The Console checks the request's Host and Origin. Use the exact address the Console listens on, and if it was started with `--public-origin`, put that origin in `consoleOrigin`. |
| "No camera" on the real robot | The robot's Console needs `--camera-preview`. Check the camera row in its Devices list. |
| Phone shows offline on the scoreboard | The phone must stay on the game page with the screen on. |
| The robot's address starts with `https://` and you get a certificate error | Set `tls.caFile` to the robot's certificate. Last resort: `tls.insecure: true`. |

## How it works (for your pitch)

- `server.mjs` serves the scoreboard and, for each player, passes the phone's requests to
  that robot's Console. It adds the game screen to the Console page, and routes the
  camera's separate "lane" ports through the same address. It also sends the Host and
  Origin headers the Console requires. It runs the game: countdown, tilt-based K.O.
  detection, scores and the round timer.
- `public/overlay.js` is the phone game screen. The sticks set the Console's Walk speed
  sliders, and the READY buttons pick and run the Console's walk skills. The camera uses
  the Console's own `camera-worker.js`. Every 150 ms it reports the body tilt to the game
  server.
- `public/scoreboard.*` is the big screen.
- `colab/gorino_sim_colab.ipynb` runs the simulator and the game on Google Colab.
- `mock/` is a pretend robot + Console. It copies the real Console's page layout, its
  Host/Origin checks, its security policy and its camera format, so you can test anywhere.

No npm packages are needed.

**Tested:** 41 automated browser checks against the pretend robots: steering, sidestep,
STOP, CHARGE, stance changes, camera, countdown lock, automatic and referee K.O., post-fall device
release recovery (`Retry device release` / `Check device release`), scoring, and the
phone-lock safety stop. Another 12 checks run the game behind an HTTPS front end that blocks
live updates, like Colab's port viewer. Also verified against the real Onboard Web Console in
the MuJoCo `m3-linux-v0.2.1` simulator on Colab (`manual_walk` skills and live body tilt).
**Not yet tested on real Gorino hardware.** Do Step 1 on each robot early.

## Run the automated tests

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install playwright && python -m playwright install chromium
bash tests/run_tests.sh
```

It starts two pretend robots and the game, then drives phones and the scoreboard in a
hidden browser: 41 game checks, plus 12 behind an HTTPS front end like Colab's.

## Screenshots

`screenshots/` shows a labelled overview of both screens (`ui-overview.png`), the phone while
charging, the win and K.O. screens, and the scoreboard (taken with the pretend robots).
