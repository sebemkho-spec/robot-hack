"""Phone + scoreboard through an HTTPS front end that blocks event streams (like Colab)."""
import json, os, sys, time, urllib.request
from playwright.sync_api import sync_playwright

def get(url):
    with urllib.request.urlopen(url) as r:
        return json.loads(r.read())

def post(url):
    urllib.request.urlopen(urllib.request.Request(url, method="POST", data=b""))

def debug(port):
    return get(f"http://127.0.0.1:{port}/api/mock/debug")

results = []
def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""), flush=True)

def wait_until(fn, timeout=8.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            v = fn()
            if v:
                return v
        except Exception:
            pass
        time.sleep(0.1)
    return False

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None, headless=True)
    ctx = b.new_context(ignore_https_errors=True, viewport={"width": 1280, "height": 720})
    errors = []
    board = ctx.new_page()
    board.on("dialog", lambda d: d.accept())
    board.goto("https://localhost:8444/")
    phone = ctx.new_page()
    phone.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    phone.on("pageerror", lambda e: errors.append("PAGEERROR " + str(e)))
    phone.goto("https://localhost:8443/")
    phone.wait_for_selector("#gorino-hud.gx-visible", timeout=8000)

    media = phone.evaluate("document.querySelector('meta[name=\"media-origin\"]').content")
    check("media lane is https and same-origin", media == "https://localhost:8443/__lane/9101", media)
    cam = wait_until(lambda: phone.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-has-camera')"), 10)
    check("camera works over HTTPS front end", bool(cam))

    st = wait_until(lambda: "Free drive" in phone.inner_text("#gorino-hud .gx-phase") or "Round" in phone.inner_text("#gorino-hud .gx-phase"), 6)
    check("phone gets game state although streams are blocked", bool(st), phone.inner_text("#gorino-hud .gx-phase"))
    sb = wait_until(lambda: board.inner_text("#connection").startswith("Live"), 6)
    check("scoreboard falls back to polling", bool(sb), board.inner_text("#connection"))
    url_text = board.inner_text("[data-player=red] .url")
    check("scoreboard doesn't show wrong phone link behind front end", url_text.startswith("Use the Red link"), url_text)

    phone.bring_to_front()
    phone.click("#gorino-hud .gx-walk >> nth=0")
    ok = wait_until(lambda: phone.evaluate("document.querySelector('#gorino-hud').classList.contains('gx-walking')"), 8)
    check("READY works through front end", bool(ok))
    phone.keyboard.down("w")
    fw = wait_until(lambda: debug(9001)["command"]["forward"] > 0.5, 5)
    check("keyboard driving works through front end", bool(fw), str(debug(9001)["command"]))
    phone.keyboard.up("w")
    wait_until(lambda: debug(9001)["command"]["forward"] == 0, 4)
    tilt = wait_until(lambda: get("http://127.0.0.1:8080/api/state")["players"]["red"]["hasTilt"], 5)
    check("tilt reaches the game", bool(tilt))

    board.click("#start")
    fight = wait_until(lambda: get("http://127.0.0.1:8080/api/state")["phase"] == "fight", 8)
    check("round starts", bool(fight))
    post("http://127.0.0.1:9001/api/mock/push")
    ko = wait_until(lambda: get("http://127.0.0.1:8080/api/state")["phase"] == "ko", 5)
    check("auto K.O. through front end", bool(ko))
    banner = wait_until(lambda: phone.inner_text("#gorino-hud .gx-setup-banner").startswith("K.O."), 4)
    check("phone shows K.O. via polling", bool(banner), phone.inner_text("#gorino-hud .gx-setup-banner"))

    bad = [e for e in errors if "Mixed Content" in e or "Content Security Policy" in e or "PAGEERROR" in e]
    check("no mixed-content / CSP / script errors", not bad, "; ".join(bad[:3]))
    b.close()

print(f"\n{sum(results)}/{len(results)} proxy checks passed")
sys.exit(0 if all(results) else 1)
