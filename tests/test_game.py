"""Browser checks for the whole game, against two pretend robots. Run via tests/run_tests.sh."""
import json, os, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

SHOTS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(tempfile.gettempdir(), "gorino-tests")
os.makedirs(SHOTS, exist_ok=True)

def get(url):
    with urllib.request.urlopen(url) as r:
        return json.loads(r.read())

def post(url):
    req = urllib.request.Request(url, method="POST", data=b"")
    with urllib.request.urlopen(req) as r:
        return r.read()

def debug(port):
    return get(f"http://127.0.0.1:{port}/api/mock/debug")

results = []
def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)

def wait_until(fn, timeout=8.0, step=0.1):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
            if last:
                return last
        except Exception as e:
            last = e
        time.sleep(step)
    return False

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME") or None, headless=True)
    phone = dict(viewport={"width": 844, "height": 390}, has_touch=True, is_mobile=True, device_scale_factor=2)
    errors = {"red": [], "blue": [], "board": []}

    board_ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    board = board_ctx.new_page()
    board.on("console", lambda m: errors["board"].append(m.text) if m.type in ("error", "warning") else None)
    board.on("dialog", lambda d: d.accept())
    board.goto("http://127.0.0.1:8080/")

    pages = {}
    for team, port in (("red", 8081), ("blue", 8082)):
        ctx = browser.new_context(**phone)
        page = ctx.new_page()
        page.on("console", lambda m, t=team: errors[t].append(m.text) if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e, t=team: errors[t].append("PAGEERROR " + str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(f"http://127.0.0.1:{port}/")
        pages[team] = page

    red, blue = pages["red"], pages["blue"]

    # --- HUD loads and lists skills
    red.wait_for_selector("#gorino-hud.gx-visible", timeout=5000)
    walks = red.wait_for_function("document.querySelectorAll('#gorino-hud .gx-walk').length", timeout=5000)
    labels = red.eval_on_selector_all("#gorino-hud .gx-walk", "els => els.map(e => e.textContent)")
    extras = red.eval_on_selector_all("#gorino-hud .gx-extra", "els => els.map(e => e.textContent)")
    check("walk buttons listed", labels == ["READY · Bipedal Walk", "READY · Quadrupedal Walk"], str(labels))
    check("stance-change buttons listed", len(extras) == 2, str(extras))
    check("console UI hidden", red.evaluate("getComputedStyle(document.querySelector('#walk-actions')).visibility") == "hidden")
    red.screenshot(path=f"{SHOTS}/1-phone-setup.png")

    # --- camera through proxy + real camera-worker.js
    cam = wait_until(lambda: red.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-has-camera')"), 8)
    check("robot camera live on phone", bool(cam))

    # --- ready up red (bipedal)
    red.bring_to_front()
    red.click("#gorino-hud .gx-walk >> nth=0")
    ok = wait_until(lambda: red.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-walking')"), 6)
    check("red enters walk mode", bool(ok))

    # --- drive with the left stick (mouse drives pointer events)
    box = red.locator("#gorino-hud .gx-stick-left").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    red.mouse.move(cx, cy)
    red.mouse.down()
    red.mouse.move(cx + box["width"] * 0.25, cy - box["height"] * 0.5, steps=5)
    moved = wait_until(lambda: (lambda c: c["forward"] > 0.3 and c["yaw"] < 0)(debug(9001)["command"]), 4)
    cmd = debug(9001)["command"]
    check("stick up-right -> forward + right turn reaches robot", bool(moved), str(cmd))
    red.screenshot(path=f"{SHOTS}/2-phone-driving.png")
    red.mouse.up()
    stopped = wait_until(lambda: all(v == 0 for v in debug(9001)["command"].values()), 4)
    check("releasing stick stops robot", bool(stopped), str(debug(9001)["command"]))

    # --- sidestep with right stick
    box = red.locator("#gorino-hud .gx-stick-right").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    red.mouse.move(cx, cy)
    red.mouse.down()
    red.mouse.move(cx - box["width"] * 0.5, cy, steps=5)
    side = wait_until(lambda: debug(9001)["command"]["lateral"] > 0.1, 4)
    check("right stick left -> step left (positive lateral)", bool(side), str(debug(9001)["command"]))
    red.mouse.up()
    wait_until(lambda: all(v == 0 for v in debug(9001)["command"].values()), 4)

    # --- keyboard
    red.keyboard.down("w")
    kb = wait_until(lambda: debug(9001)["command"]["forward"] > 0.5, 4)
    check("keyboard W drives forward", bool(kb), str(debug(9001)["command"]))
    red.keyboard.up("w")
    wait_until(lambda: debug(9001)["command"]["forward"] == 0, 4)

    # --- STOP button beats the stick
    box = red.locator("#gorino-hud .gx-stick-left").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    red.keyboard.down("w")
    wait_until(lambda: debug(9001)["command"]["forward"] > 0.5, 4)
    red.keyboard.down("Space")
    st = wait_until(lambda: debug(9001)["command"]["forward"] == 0, 4)
    check("STOP (space) zeroes speed while stick held", bool(st), str(debug(9001)["command"]))
    red.keyboard.up("Space")
    red.keyboard.up("w")
    wait_until(lambda: debug(9001)["command"]["forward"] == 0, 4)

    # --- CHARGE: full speed ahead for 1.5 s, then a cooldown
    red.click("#gorino-hud .gx-charge")
    ch = wait_until(lambda: debug(9001)["command"]["forward"] >= 0.6 - 1e-9, 3)
    check("CHARGE drives at full forward speed with no stick", bool(ch), str(debug(9001)["command"]))
    sbc = wait_until(lambda: board.inner_text("[data-player=red] .state") == "CHARGING!", 3)
    check("scoreboard shows CHARGING!", bool(sbc), board.inner_text("[data-player=red] .state"))
    end = wait_until(lambda: debug(9001)["command"]["forward"] == 0, 4)
    check("CHARGE ends by itself", bool(end), str(debug(9001)["command"]))
    red.click("#gorino-hud .gx-charge")
    time.sleep(1.0)
    cool = debug(9001)["command"]["forward"] == 0 and red.inner_text("#gorino-hud .gx-charge").strip().endswith("s")
    check("CHARGE has a cooldown", cool, red.inner_text("#gorino-hud .gx-charge"))
    wait_until(lambda: red.inner_text("#gorino-hud .gx-charge").strip() == "CHARGE", 8)
    red.keyboard.press("c")
    wait_until(lambda: debug(9001)["command"]["forward"] > 0.3, 3)
    red.keyboard.down("Space")
    stc = wait_until(lambda: debug(9001)["command"]["forward"] == 0, 3)
    check("STOP cancels a CHARGE", bool(stc), str(debug(9001)["command"]))
    red.keyboard.up("Space")
    time.sleep(1.6)
    check("cancelled CHARGE stays stopped", debug(9001)["command"]["forward"] == 0, str(debug(9001)["command"]))

    # --- blue: quadrupedal walk refused until stance changes
    blue.bring_to_front()
    blue.wait_for_function("document.querySelectorAll('#gorino-hud .gx-walk').length == 2", timeout=5000)
    blue.click("#gorino-hud .gx-walk >> nth=1")
    msg = wait_until(lambda: "not in the quadrupedal pose" in blue.inner_text("#gorino-hud .gx-setup-status"), 4)
    check("wrong-stance start shows Console's reason", bool(msg), blue.inner_text("#gorino-hud .gx-setup-status"))
    blue.click("#gorino-hud .gx-extra >> nth=0")  # bipedal -> quadrupedal
    fin = wait_until(lambda: blue.is_visible("#gorino-hud .gx-finish"), 5)
    check("transition run shows 'Finish current run'", bool(fin))
    wait_until(lambda: debug(9002)["run"] and debug(9002)["run"]["phase"] == "holding", 5)
    blue.click("#gorino-hud .gx-finish")
    wait_until(lambda: debug(9002)["run"] is None, 4)
    blue.click("#gorino-hud .gx-walk >> nth=1")
    ok = wait_until(lambda: blue.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-walking')"), 6)
    check("blue walks on all fours after stance change", bool(ok), json.dumps(debug(9002)["run"]))

    # --- scoreboard sees both ready
    rd = wait_until(lambda: board.inner_text("[data-player=red] .state") == "READY" and board.inner_text("[data-player=blue] .state") == "READY", 5)
    check("scoreboard shows both READY", bool(rd))
    tilt_blue = get("http://127.0.0.1:8080/api/state")["players"]["blue"]["tilt"]
    check("quad stance baseline -> near-zero tilt", tilt_blue is not None and tilt_blue < 10, str(tilt_blue))
    board.screenshot(path=f"{SHOTS}/3-scoreboard-lobby.png")

    # --- start round; controls locked during countdown
    board.click("#start")
    wait_until(lambda: get("http://127.0.0.1:8080/api/state")["phase"] == "countdown", 2)
    red.bring_to_front()
    red.keyboard.down("w")
    time.sleep(0.8)
    locked = debug(9001)["command"]["forward"] == 0 and get("http://127.0.0.1:8080/api/state")["phase"] == "countdown"
    check("driving locked during countdown", locked, str(debug(9001)["command"]))
    red.screenshot(path=f"{SHOTS}/4-phone-countdown.png")
    fight = wait_until(lambda: get("http://127.0.0.1:8080/api/state")["phase"] == "fight", 4)
    check("countdown -> FIGHT", bool(fight))
    locked_stance = wait_until(lambda: blue.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-in-round') && getComputedStyle(document.querySelector('#gorino-hud .gx-extras')).display === 'none' && getComputedStyle(document.querySelector('#gorino-hud .gx-extras-note')).display === 'block'"), 3)
    check("stance changes locked during a round", bool(locked_stance))
    go = wait_until(lambda: debug(9001)["command"]["forward"] > 0.5, 4)
    check("driving unlocks at FIGHT", bool(go), str(debug(9001)["command"]))
    time.sleep(1.4)  # let the FIGHT! banner clear
    red.screenshot(path=f"{SHOTS}/5-phone-fight.png")

    # --- knock blue over while red keeps W held: the K.O. itself must stop red
    post("http://127.0.0.1:9002/api/mock/push")
    ko = wait_until(lambda: get("http://127.0.0.1:8080/api/state")["phase"] == "ko", 4)
    state = get("http://127.0.0.1:8080/api/state")
    check("tip-over detected as K.O.", bool(ko) and state["winner"] == "red", f"winner={state['winner']} reason={state['reason']}")
    check("score updated", state["players"]["red"]["score"] == 1 and state["players"]["blue"]["score"] == 0)
    time.sleep(0.5)
    rb = red.inner_text("#gorino-hud .gx-banner-big")
    bb = blue.inner_text("#gorino-hud .gx-banner-big")
    check("phones show YOU WIN! / K.O.", rb == "YOU WIN!" and bb == "K.O.", f"red={rb!r} blue={bb!r}")
    sb = wait_until(lambda: blue.inner_text("#gorino-hud .gx-setup-banner").startswith("K.O."), 3)
    check("fallen player's setup card shows K.O. on top", bool(sb), blue.inner_text("#gorino-hud .gx-setup-banner"))
    red.screenshot(path=f"{SHOTS}/6-phone-win.png")
    blue.screenshot(path=f"{SHOTS}/7-phone-ko.png")
    board.screenshot(path=f"{SHOTS}/8-scoreboard-ko.png")
    stopped = wait_until(lambda: debug(9001)["command"]["forward"] == 0, 3)
    check("winner's robot stops after K.O.", bool(stopped), str(debug(9001)["command"]))
    red.keyboard.up("w")
    fell = wait_until(lambda: not blue.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-walking')"), 3)
    check("fallen robot's phone returns to setup", bool(fell), blue.inner_text("#gorino-hud .gx-status"))
    rel_btn = wait_until(lambda: blue.is_visible("#gorino-hud .gx-recover") and blue.is_visible("#gorino-hud .gx-handback"), 3)
    check("post-fall setup shows device release recovery buttons", bool(rel_btn))
    blue.click("#gorino-hud .gx-recover")
    rel_done = wait_until(lambda: not blue.is_visible("#gorino-hud .gx-recover") and "Device released." in blue.inner_text("#gorino-hud .gx-setup-status"), 3)
    check("Retry device release clears release prompt", bool(rel_done), blue.inner_text("#gorino-hud .gx-setup-status"))

    # --- manual K.O. path in round 2
    post("http://127.0.0.1:9002/api/mock/reset")
    board.click("#start")
    wait_until(lambda: get("http://127.0.0.1:8080/api/state")["phase"] == "fight", 6)
    board.click("[data-player=red] .ko")
    st = wait_until(lambda: get("http://127.0.0.1:8080/api/state")["winner"] == "blue", 3)
    check("referee Call K.O. works", bool(st))
    s = get("http://127.0.0.1:8080/api/state")
    check("1-1 after two rounds", s["players"]["red"]["score"] == 1 and s["players"]["blue"]["score"] == 1, str({k: v['score'] for k, v in s['players'].items()}))

    # --- phone switching away withdraws the run (Console safety)
    red.evaluate("""() => { Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
                     document.dispatchEvent(new Event('visibilitychange')); }""")
    gone = wait_until(lambda: debug(9001)["run"] is None, 3)
    check("hiding the phone tab stops the robot run", bool(gone))

    # --- console mode toggle
    red.evaluate("() => { Object.defineProperty(document, 'hidden', {configurable: true, get: () => false}); }")
    red.click("#gorino-hud .gx-menu-button")
    red.click("#gorino-hud .gx-menu-item[data-action=console]")
    vis = red.evaluate("getComputedStyle(document.querySelector('#walk-actions')).visibility")
    back = red.is_visible("#gorino-back")
    check("menu can reveal full Console + back button", vis == "visible" and back)
    red.click("#gorino-back")
    check("back to game", red.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-visible')"))

    for team, errs in errors.items():
        bad = [e for e in errs if "Content Security Policy" in e or "PAGEERROR" in e or "Refused" in e]
        check(f"no CSP / script errors on {team}", not bad, "; ".join(bad[:3]))
        if errs:
            print(f"  ({team} console messages: {errs[:5]})")
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
