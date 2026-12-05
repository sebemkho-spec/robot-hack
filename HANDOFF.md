# Handoff: test and fix Gorino Robot Battle

Hi! Seb sent you this so you can **test the game and fix whatever breaks**. This guide covers:
- what the game is and how it works
- how to run it, and what to test (in order)
- what is most likely to break, and where to fix it
- how to fix things without breaking the robot's safety features

**If you use an AI assistant, give it this whole file first.** Section 11 has a ready-made
brief to paste in.

---

## 0. The short version

1. **Run the demo with pretend robots** on your laptop. About 10 minutes. [Section 4](#4-stage-1-the-demo-with-pretend-robots)
2. **Run the automated tests.** About 5 minutes. [Section 5](#5-stage-2-the-automated-tests)
3. **Test with the MuJoCo simulator** on a Linux PC or Google Colab. About an hour. [Section 6](#6-stage-3-the-mujoco-simulator)
4. **Test on one real robot, then two.** [Section 7](#7-stage-4-the-real-robots)
5. **Fix what breaks** (sections 8–10). Run the tests after every fix, then commit and push.

Don't skip ahead. Each stage catches problems more cheaply than the next one.

---

## 1. What the game is

- **Two players, two Gorino M3.2 robots, two phones.** Gorino is MimicVerse's robot. It can walk
  on two legs or on all fours, and switch between the two.
- **Each phone is a game controller.** The robot's camera fills the screen, with two thumb sticks
  and a big STOP button on top.
- **Knock the other robot over to win the round.** Best of 3.
- **A laptop runs the game server.** It also shows a scoreboard on a big screen, where a referee
  starts each round.

## 2. How it works (read this before changing any code)

```
Red phone  ──> game server :8081 ──> Red robot's Onboard Web Console
Blue phone ──> game server :8082 ──> Blue robot's Onboard Web Console
Big screen ──> game server :8080   (scoreboard + referee buttons)
```

1. **Each robot already has a control web page,** the *Onboard Web Console*. In it you pick
   **Bipedal Walk** and press **Run skill**. Then **Walk speed** sliders appear for forward,
   sideways and turn. **Stop** sets the speed to zero, and **Cancel skill** ends walk mode. The
   Console also shows the camera and the body's tilt.
2. **The game server sits in the middle.** The phone loads the robot's *real* Console page through
   the game server, which adds our game screen (the "overlay") on top. The overlay hides the
   Console and **presses the Console's own buttons and moves its sliders**. So all of the robot's
   safety logic stays in charge: session heartbeats, speed limits, stopping when the phone tab is
   hidden, and the protective stop after a fall.
3. **The Console only obeys requests that look like they come from itself.** It checks the
   `Host` and `Origin` parts of every web request, so the game server rewrites them. The camera,
   the 3D model and the body pose come from separate robot ports called "lanes". The server
   maps each lane to `/__lane/<port>/...` on itself.
4. **Knock-outs come from body tilt.** The Console shows which way gravity points in the robot's
   body. That's the "Body XYZ" reading, in the element `#body-motion-gravity`. Every 150 ms the
   phone reads it and sends it to the server. At **FIGHT!** the server remembers how each robot
   stands. A robot that tips **more than 55° from that for 0.6 s** is down.
5. **The Console page has strict security rules** (a Content Security Policy). Scripts and styles
   must come from files on the same site. **No inline `<style>`, no `style="..."` in HTML, no
   `onclick="..."`, no `eval`, no images, no outside URLs.** The browser silently blocks anything
   that breaks these rules. Setting `element.style.something` from a JS file is fine.

## 3. What's in the folder

| Path | What it is |
| --- | --- |
| `HANDOFF.md` | This guide |
| `README.md` | How to play: setup for the demo, the simulator and the real robots |
| `PHYSICS.md` | Can the robots really knock each other over? Forces, speeds, tactics, a kitchen-scale test |
| `server.mjs` | The game server: scoreboard, phone→robot proxy, game rules (countdown, K.O., score) |
| `public/overlay.js` / `.css` | The phone controller, added on top of the robot's Console page |
| `public/origins.js` | Tiny script that turns lane paths into full addresses for the Console |
| `public/scoreboard.*` | The big-screen scoreboard and referee buttons |
| `mock/` | A pretend robot + Console, for testing without hardware |
| `demo.mjs` | Starts two pretend robots and the game server together |
| `tests/` | Automated browser tests (`run_tests.sh` runs them all) |
| `colab/gorino_sim_colab.ipynb` | Runs the simulator and the game on Google Colab |
| `config.example.json` | Example settings: robot addresses, K.O. angle, round time |
| `screenshots/` | What the screens should look like |

You need no `npm install`. The game uses only Node.js itself.

---

## 4. Stage 1: the demo with pretend robots

**You need:** Node.js 18 or newer (check with `node --version`) and Chrome.

1. Open a terminal in the `robot-hack` folder and run:
   ```sh
   node demo.mjs
   ```
2. Open these in Chrome tabs:
   - `http://localhost:8080`: the scoreboard
   - `http://localhost:8081`: the Red controller
   - `http://localhost:8082`: the Blue controller
3. **Red tab:** click **READY · Bipedal Walk**. Drive with **W A S D**, step sideways with
   **Q E**, charge with **C** (or the CHARGE button), and stop with **Space**. Mouse-drag on
   the sticks works too.
4. **Blue tab:** click **READY · Quadrupedal Walk**. It should *fail* with "the robot is not in
   the quadrupedal pose". That's correct. Click **Change stance: Bipedal to Quadrupedal**, wait,
   click **Finish current run**, then **READY · Quadrupedal Walk** again.
5. **Scoreboard:** click **Start round**. Watch the 3-2-1 countdown, then FIGHT.
6. Open `http://127.0.0.1:9002/mock` and click **Push the robot over**. Red should win the round.
7. **Phones:** they must be on the same Wi-Fi as the laptop. Use the laptop address the demo
   prints, and allow incoming connections if your Mac asks.
8. Stop with **Ctrl+C**.

> The pretend robots were written by reading the real robot's source code. They copy its page,
> its rules and its camera format, **but they are not the real thing**. Passing here doesn't
> prove the real robot will behave the same.

## 5. Stage 2: the automated tests

On a Mac or Linux (on Windows, use WSL). Stop the demo first, because the tests use the same ports.

```sh
python3 -m venv .venv && source .venv/bin/activate
pip install playwright && python -m playwright install chromium
bash tests/run_tests.sh
```

You should see **`39/39 checks passed`** and **`12/12 proxy checks passed`**.
Screenshots go to the folder the script prints.

**What the tests cover:**
- READY, steering, sidestep and STOP
- CHARGE: full speed, steering, ending by itself, the cooldown, and STOP cancelling it
- stance changes, and the stance lock during rounds
- the camera
- the countdown lock, automatic and referee K.O., and scoring
- the robot stopping when the phone tab is hidden
- no security-rule errors
- the same game behind an HTTPS front end that blocks live updates, like Colab's

**What they can't cover:** the real Console, real speed lag, real tilt values, and real falls.

**Run the tests after every change.** A change isn't done until both lines say "passed".

---

## 6. Stage 3: the MuJoCo simulator

The simulator is a pretend Gorino in a computer world. It runs the **same** robot software and
Web Console as the real robot. This is the first test against the real Console, so expect to
find bugs here.

**You need:**
- the simulator package from the organizers: `mujoco-runtime.tar.gz` and `SHA256SUMS`
- **a Linux PC with an Intel or AMD chip:** follow README section 2, *or*
- **Google Colab:** open `colab/gorino_sim_colab.ipynb` in Colab (File → Upload notebook), put
  the two simulator files in a Drive folder called `gorino`, and run the cells in order. If
  Seb's GitHub repo is still empty, set `GAME_REPO = ''` in the first cell and also put
  `robot-hack.zip` in that Drive folder.

**First check, before anything else:** in the simulator's Console, pick Bipedal Walk → Run
skill. **Do Walk speed sliders appear?** If not, the profile has no hand-driven walk
(`manual_walk`), and the game cannot work. Stop and ask the organizers for a profile that has one.

**Checklist** (write down what happens for each):

| # | Do this | Passes if |
| --- | --- | --- |
| 1 | READY · Bipedal Walk | Controls appear; the robot stands on its own in the 3D view (☰ → Show the robot's full Console) |
| 2 | Forward, then turn left and right | Walks forward and turns the right way |
| 3 | Sidestep | Steps sideways the right way (or the right stick is hidden) |
| 4 | Hold forward, then STOP | Stops |
| 5 | Walk hard and watch the tilt on the scoreboard | Note the **biggest number**. It should stay well below 55 |
| 6 | Restart the server with `--ko-degrees 5`, start a round, walk | The game calls K.O. within a second |
| 7 | ☰ → Cancel the robot's run | The robot goes back on its stand; READY works again |
| 8 | Tap CHARGE | Full speed ahead for 1.5 s, then it stops by itself. Note how fast it actually gets (the robot's acceleration limit may cap it) |
| 8b | Change stance between rounds, then READY · Quadrupedal Walk | Expected to **fail** in the simulator (ending a run puts the robot back on its two-legged stand). Try the organizers' four-legged profile instead (see problem 13) |
| 9 | Drive for a minute | Note the **delay** between stick and movement |

**Bring back:**
- the biggest tilt while walking
- the delay
- any error message, copied exactly
- screenshots of anything odd

## 7. Stage 4: the real robots

**Safety first:**
- **Ask the organizers before letting robots knock each other over.** Falls can damage them.
- Use mats or a soft floor, start at slow speed, and keep a person beside each robot.
- Test **STOP** and the **phone-lock stop** before anything else.

**Order:**
1. On a laptop, open each robot's Console directly and check that the Walk speed sliders appear.
   This is README section 3, step 1.
2. Start the game:
   `node server.mjs --red http://RED-ROBOT-ADDRESS --blue http://BLUE-ROBOT-ADDRESS`
   (or use a `config.json`; see `config.example.json`).
3. **One robot at a time:**
   - check READY, the sticks, STOP and the phone-lock stop
   - check the camera
   - check that the tilt number moves on the scoreboard
   - press **Call K.O.**
4. After a fall, the robot's motors are off. Hold it still in its starting pose, and check that
   the phone can get back to READY (see problem 6 in section 8).
5. **Then both robots:** gentle pushes first, full matches last.

**Settings you may need** (all in `config.json`):
- `consoleOrigin`: if the robot's Console was started with `--public-origin`
- `tls.caFile`: if the robot uses HTTPS with its own certificate
- `game.koTiltDegrees` and `game.koHoldMs`: to tune knock-outs using your Stage 3 numbers

---

## 8. What is most likely to break (and where to fix it)

Ordered by how likely it is. The file and function names point to where to look.

| # | Symptom | Likely cause | Where to look |
| --- | --- | --- | --- |
| 1 | No READY buttons, or "no hand-driven walk" | The robot's profile has no `manual_walk` | Ask the organizers. Code: `overlay.js` → `renderActions()` |
| 2 | READY works but the sticks do nothing | The Console isn't showing its speed sliders yet, or the real Console differs from the pretend one (element ids, timing) | `overlay.js` → the `ui` object and `drive()`. Compare with the Console's `walk.html` and `console.js` (section 12) |
| 3 | The robot reacts slowly | Every speed change is a full request through Skill Execution. The game sends 8 speed steps each way | `overlay.js` → `toSpeed()` and the 50 ms `drive` loop. Fewer steps means fewer requests |
| 4 | Scoreboard says "no body sensor" | The robot's Console doesn't show Body XYZ. On the board this needs `body_feedback: true` | Ask the organizers. Code: `overlay.js` → `readGravity()` |
| 5 | Wrong or missed K.O.s | Thresholds don't fit the real robot | `config.json` → `koTiltDegrees`, `koHoldMs`. Logic: `server.mjs` → `tick()` and `beginFight()` |
| 6 | After a fall, READY never works again | The real Console may need **Check device release** or **Retry device release** before a new run. The setup card only offers "Finish current run", which is Cancel skill | For now: ☰ → Show the robot's full Console. Fix: add buttons in `overlay.js` that click `#walk-check-handback` and `#walk-recover-release` |
| 7 | No camera | The robot's Console wasn't started with `--camera-preview`. The simulator usually has no camera | Ask the organizers. Code: `overlay.js` → `startCamera()` |
| 8 | "Can't reach the robot" or "The request must come from this console." | Wrong address, or the Console uses `--public-origin` | `config.json` → `console`, `consoleOrigin`. Code: `server.mjs` → `forward()` |
| 9 | HTTPS certificate error | The robot uses its own certificate | `config.json` → `tls.caFile` |
| 10 | The robot stops when the phone sleeps | Working as intended: the Console withdraws the run when the tab hides | Turn off auto-lock on the phones |
| 11 | iPhone quirks | iPhone Safari has no vibration and no full screen. The camera needs iOS 16.4+ | `overlay.js` → `startCamera()`, the fullscreen menu item |
| 12 | Colab stops, or the links won't open | Colab's free tier can stop web-page use, and the links only work in your own signed-in Chrome | Use a Linux PC for long tests |
| 13 | Change stance doesn't lead to a working four-legged walk | Every skill run starts with the motors off and ends with them off. In the simulator, ending a run (Cancel) snaps the robot back to its starting stand. So a transition can't hand over smoothly to the next walk | Start the robot in its four-legged pose (or use the organizers' four-legged simulator profile) and tap READY · Quadrupedal Walk. For the same reason, **moves that chain skills mid-fight (like a "dive") can't work** |
| 14 | CHARGE feels weak | It can't beat the robot's installed top speed, and the robot's acceleration limit may stop it reaching that speed within 1.5 s | `overlay.js` → `CHARGE_MS` and `CHARGE_COOLDOWN_MS` |

## 9. How to fix things

1. **Reproduce it.** Write down the exact steps.
2. **Find the cause.** Places to look:
   - Chrome DevTools: the Console tab shows errors, and the Network tab shows failed requests
   - the game server's terminal output
   - ☰ → Show the robot's full Console, for the Console's own messages
3. **Make the smallest change** that fixes it.
4. **If the real Console behaves differently from the pretend robot:** first change `mock/` to
   match the real behaviour and watch a test fail, *then* fix the game. That way the tests keep
   protecting your fix.
5. **Run `bash tests/run_tests.sh`.** Everything must pass.
6. **Re-test** on the simulator or robot where you found the bug.
7. **Commit** with a message that says what you changed and why. To push, ask Seb to add you as
   a collaborator on `github.com/sebemkho-spec/robot-hack`, or send the files back to him.

**Bug report template**
```
What I did:
What I expected:
What happened:            (copy error messages exactly)
Where:                    (pretend robot / simulator / real robot Red or Blue; phone model + browser)
Logs/screenshots:         (game server terminal, Chrome DevTools, /content/gorino-logs on Colab)
```

## 10. Rules: don't break these

1. **Move the robot only through the Console's own controls.** Don't call Robot Control or Skill
   Execution directly, and don't add new ways to make the robot move.
2. **Keep every stop:**
   - STOP beats the sticks and cancels a CHARGE
   - controls are locked during the countdown
   - speed goes to zero after a K.O.
   - the Console stops the robot when the phone tab is hidden. Don't block `visibilitychange`
     or `pagehide`.
3. **Keep the `Host` / `Origin` rewriting and the lane mapping** in `server.mjs`. Don't switch off
   the robot's checks. Leave `tls.insecure` off unless there's no other way.
4. **Follow the Console's security rules** for anything added to its page: no inline scripts or
   styles, no `eval`, no images, no outside URLs (section 2, point 5).
5. **Don't raise speed limits, or change the robot's installed software or profile.** Ask the
   organizers.
6. **All tests must pass after every change,** and add a test when you can.

## 11. Using an AI assistant (Gemini or any other)

**Tips**
- Give it this file first. Then give it only the files it needs for the problem.
- Paste error messages **exactly**, and name the file and function.
- Ask for **the smallest change, as a diff**, not a rewritten file. Ask it to explain why.
- Run the tests after every change it suggests.
- **Watch for these common AI mistakes:**
  - adding inline styles or `style="..."`: the page's security rules block them
  - sending requests to the robot's address straight from the phone: blocked by the Origin
    checks and browser rules
  - deleting the Host/Origin code because it "looks unnecessary"
  - removing the polling fallback
  - making speeds change continuously: it floods the robot with requests
  - guessing how the Console works instead of reading its source (section 12)

**Brief to paste into the AI**
```
You are helping test and fix "Gorino Robot Battle", a hackathon game. Two players drive two
Gorino M3.2 robots (by MimicVerse) from phones and try to knock each other over. Best of 3.

Architecture:
- server.mjs (Node 18+, no npm packages): scoreboard on :8080, and one proxy per player
  (:8081 Red, :8082 Blue) to that robot's Onboard Web Console. It injects /__game/origins.js,
  /__game/overlay.css and /__game/overlay.js into the Console's HTML. It sets Host and Origin
  to the Console's own values, because the Console rejects anything else. It maps the robot's
  media lanes (camera, 3D model, pose) to /__lane/<port>/... It runs the game: countdown,
  K.O. by tilt (55° from the fight-start pose for 600 ms), score and timer. State goes to
  phones by SSE (/__game/events), with a polling fallback (/__game/state). Phones POST
  /__game/report every 150 ms.
- public/overlay.js: the phone controller, injected into the real Console page. It hides the
  Console and drives it only through the Console's own DOM:
  #walk-action (select) and #walk-start pick and run a skill. #walk-speed is the speed panel,
  shown only while the robot is in walk mode. #walk-speed-forward, -lateral and -yaw are range
  inputs: set .value, then dispatch an 'input' event. #walk-speed-zero is Stop, #walk-stop is
  Cancel skill, and #walk-status / #walk-speed-status hold messages. #body-motion-gravity holds
  the "x, y, z" tilt text. The camera uses the Console's own worker:
  new Worker('/camera-worker.js') with {canvas, consoleInstance, mediaOrigin}.
  A CHARGE button sets full forward speed for 1.5 s (6 s cooldown) through the same sliders.
  Every skill run starts and ends with the motors off, so skills can't be chained mid-fight.
- public/scoreboard.*: the referee screen. mock/: a pretend robot and Console with the same
  element ids, Host/Origin checks and security policy. tests/run_tests.sh: Playwright tests
  (39 game checks + 12 behind an HTTPS front end). They must all pass.

Hard rules:
1. Never move the robot except through the Console's own controls. No direct calls to
   Robot Control or Skill Execution.
2. The Console page's Content Security Policy is:
   default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self';
   connect-src 'self' <lanes>
   So: no inline <script> or <style>, no style="" in HTML, no inline event handlers,
   no eval or new Function, no images, no outside URLs. element.style from a .js file is fine.
3. Keep STOP, the countdown lock, zero speed after a K.O., and the Console's
   stop-when-the-tab-is-hidden behaviour.
4. Keep the Host/Origin rewriting and lane mapping in server.mjs.
5. Make the smallest change, show it as a diff, and explain why. I will run
   bash tests/run_tests.sh after each change.

How the robot side really works: github.com/mimicverse/onboard. See
apps/operator-console/web/console.js, walk.html and src/http_lane.rs. Read them instead of
guessing.
```

## 12. Useful links

- **The game repo:** github.com/sebemkho-spec/robot-hack
- **Onboard** (the Web Console, the simulator launcher, docs): github.com/mimicverse/onboard
  - `apps/README.md`: what the Console can do
  - `apps/operator-console/web/walk.html` and `console.js`: the Skills panel the overlay drives
  - `apps/operator-console/src/http_lane.rs`: the Host/Origin checks
  - `docs/simulation.md` and `docs/assembly.md`: the simulator and the real robot
- **Skill Execution:** github.com/mimicverse/onboard-skill-execution
- **Robot Control:** github.com/mimicverse/onboard-robot-control
- **Gorino overview:** mimicverse.github.io/gorino

## 13. Questions to ask the organizers early

1. **Hand-driven walk:** do the robot *and* simulator profiles include one (`manual_walk`)?
2. **Body tilt:** does the robot's Console show Body XYZ (`body_feedback: true`)?
3. **Camera:** is the robot's camera set up in its Console (`--camera-preview`)?
4. **Addresses:** what are the robots' Console addresses? Is it HTTPS? Is there a public origin?
5. **Falls:** may the robots knock each other over? With mats? Any speed limits?
6. **Simulator package:** can we have `mujoco-runtime.tar.gz` and `SHA256SUMS`?

## 14. Done checklist

- [ ] The demo works on your laptop
- [ ] Tests pass (39 + 12)
- [ ] Simulator checklist passes. Max walking tilt: ___° · Delay: ___ s
- [ ] Each real robot: READY, the sticks, STOP, the phone-lock stop, camera, tilt, READY after a fall
- [ ] A full two-robot match, from Start round to the match winner
- [ ] Fixes are committed with the tests still passing, and sent or pushed

## Glossary

- **Console:** the robot's own control web page (Onboard Operator Console).
- **Skill:** something the robot can do, like Bipedal Walk. A *manual* walk is one you steer live.
- **Run:** one go of a skill. **Cancel skill** ends it.
- **Lane:** a separate robot port for camera, 3D model or pose data.
- **Host / Origin:** parts of a web request. The Console checks them to see who's asking.
- **CSP (Content Security Policy):** browser rules for what a page may load or run.
- **K.O.:** knock-out.
- **Mock / pretend robot:** fake robot software for testing without hardware.
