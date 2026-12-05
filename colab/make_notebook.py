"""Builds colab/gorino_sim_colab.ipynb. Run: python3 colab/make_notebook.py"""
import json
from pathlib import Path

cells = []

def md(text):
    cells.append({"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)})

def code(text, title=None):
    cells.append({
        "cell_type": "code", "metadata": {"cellView": "form"} if title else {},
        "execution_count": None, "outputs": [],
        "source": text.strip("\n").splitlines(keepends=True),
    })

md("""
# Gorino Robot Battle: MuJoCo simulator on Colab

This notebook runs the **Gorino MuJoCo simulator** and the **robot battle game** on a Colab
computer, so you can test the game before touching a real robot.

**Before you start**
1. **Runtime → Change runtime type**: a CPU runtime is fine (no GPU needed). Keep the latest runtime version.
2. In Google Drive, make a folder **`gorino`** in My Drive and put the simulator package from the
   organizers in it: `mujoco-runtime.tar.gz` and `SHA256SUMS`. The notebook downloads the game
   itself from GitHub.
3. Use **Chrome on your laptop**. Colab's links only open in *your* browser, so here you drive
   with the **keyboard**. Phones are for the real robots.
4. Then run the cells from top to bottom (Shift+Enter).

**Colab's rules:** free sessions that are used mainly through a web page may be stopped
without warning, and every session ends after at most 12 hours. Keep tests short, and just
run the cells again if it stops. Don't add tunnels like ngrok; Colab doesn't allow remote proxies.
""")

code("""
# @title Settings
DRIVE_FOLDER = '/content/drive/MyDrive/gorino'  # where you put the files
GAME_REPO = 'https://github.com/sebemkho-spec/robot-hack'  # '' = use the game zip from Drive instead
USE_PRETEND_ROBOTS = False  # True = skip the simulator and use two pretend robots
KO_DEGREES = 55             # set to 5 to test knock-outs in the simulator, then back to 55
""", title=True)

code("""
# @title 1. Connect Google Drive and check the files
import json, os, re, shlex, subprocess, time
from google.colab import drive
drive.mount('/content/drive')

def sh(script):
    \"\"\"Run a bash script, show its output, and stop at the first error.\"\"\"
    result = subprocess.run(['bash', '-c', 'set -euo pipefail\\n' + script], text=True,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    print(result.stdout[-6000:])
    if result.returncode:
        raise RuntimeError(f'That step failed (exit {result.returncode}). Read the output above.')

GAME_ZIPS = ['robot-hack.zip', 'gorino-robot-battle.zip']  # either name works
need = [] if USE_PRETEND_ROBOTS else ['mujoco-runtime.tar.gz', 'SHA256SUMS']
missing = [name for name in need if not os.path.exists(os.path.join(DRIVE_FOLDER, name))]
if not GAME_REPO and not any(os.path.exists(os.path.join(DRIVE_FOLDER, name)) for name in GAME_ZIPS):
    missing.append(' or '.join(GAME_ZIPS))
if missing:
    raise FileNotFoundError(f'Put these in {DRIVE_FOLDER}: {", ".join(missing)}')
sh('. /etc/os-release; echo "Colab computer: $PRETTY_NAME, $(nproc) CPUs"; free -h | head -2')
print('All files found.')
""", title=True)

code("""
# @title 2. Install Python 3.12 and Node.js (1–3 minutes)
sh('''
. /etc/os-release
if [ "$VERSION_ID" = "22.04" ]; then
  echo "Older Colab runtime: adding the Python 3.12 package source"
  add-apt-repository -y ppa:deadsnakes/ppa > /dev/null
fi
apt-get -qq update > /dev/null
DEBIAN_FRONTEND=noninteractive apt-get -qq install -y python3.12 python3.12-venv python3.12-dev > /dev/null
python3.12 --version
if ldconfig -p | grep -q 'libpython3.12.so.1.0'; then
  echo "Shared libpython 3.12: found"
else
  echo "Shared libpython 3.12 is missing, and the simulator needs it."
  exit 1
fi
if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 18 ? 0 : 1)' 2> /dev/null; then
  echo "Installing Node.js 20"
  curl -fsSL https://nodejs.org/dist/v20.18.1/node-v20.18.1-linux-x64.tar.xz | tar -xJ -C /opt
  ln -sf /opt/node-v20.18.1-linux-x64/bin/node /usr/local/bin/node
fi
echo "Node.js $(node --version)"
''')
""", title=True)

code("""
# @title 3. Install the simulator (2–5 minutes)
if USE_PRETEND_ROBOTS:
    print('Skipped: using pretend robots.')
else:
    folder = shlex.quote(DRIVE_FOLDER)
    sh(f'''
mkdir -p /content/package
cp {folder}/mujoco-runtime.tar.gz {folder}/SHA256SUMS /content/package/
cd /content/package
awk '$2 == "mujoco-runtime.tar.gz"' SHA256SUMS | sha256sum --check --strict
rm -rf /opt/onboard && mkdir -p /opt/onboard
tar -xzf mujoco-runtime.tar.gz -C /opt/onboard
cd /opt/onboard/onboard-simulation
sha256sum --check --strict --quiet SHA256SUMS && echo "Package files: OK"
python3.12 -m venv .venv
PIP_CONFIG_FILE=/dev/null .venv/bin/python -m pip --isolated install --quiet --no-index --find-links wheelhouse \\\\
  --only-binary=:all: --require-hashes -r simulation/mujoco/requirements-linux-x86_64-cp312.txt
install -d -m 0711 runtime
echo "Simulator installed."
''')
""", title=True)

code("""
# @title 4. Get the game
if GAME_REPO:
    sh(f\'\'\'
rm -rf /opt/gorino && mkdir -p /opt/gorino
GIT_TERMINAL_PROMPT=0 git clone --quiet --depth 1 {shlex.quote(GAME_REPO)} /opt/gorino/gorino-battle 2> /dev/null || true
if [ ! -f /opt/gorino/gorino-battle/server.mjs ]; then
  echo "The game isn't on GitHub at {GAME_REPO} yet (the repo may be empty or private)."
  echo "Push the code first, or set GAME_REPO = '' in Settings and put robot-hack.zip in your Drive folder."
  exit 1
fi
echo "Downloaded the game from GitHub."
\'\'\')
else:
    game_zip = next(os.path.join(DRIVE_FOLDER, name) for name in GAME_ZIPS if os.path.exists(os.path.join(DRIVE_FOLDER, name)))
    sh(f\'\'\'
rm -rf /opt/gorino && mkdir -p /opt/gorino/unpacked
unzip -q {shlex.quote(game_zip)} -d /opt/gorino/unpacked
found=$(find /opt/gorino/unpacked -maxdepth 3 -name server.mjs | head -n 1)
if [ -z "$found" ]; then echo "That zip doesn't contain the game (no server.mjs)."; exit 1; fi
mv "$(dirname "$found")" /opt/gorino/gorino-battle
echo "Unpacked the game from {os.path.basename(game_zip)}."
\'\'\')
GAME = '/opt/gorino/gorino-battle'
""", title=True)

code("""
# @title 5. Start the robot (simulator, or pretend robots)
procs = globals().get('procs', {})
LOGS = '/content/gorino-logs'
os.makedirs(LOGS, exist_ok=True)

def start(name, args, cwd):
    old = procs.get(name)
    if old and old.poll() is None:
        old.terminate()
        try:
            old.wait(30)
        except subprocess.TimeoutExpired:
            old.kill()
    log_path = f'{LOGS}/{name}.log'
    procs[name] = subprocess.Popen(args, cwd=cwd, stdout=open(log_path, 'w'), stderr=subprocess.STDOUT,
                                   start_new_session=True)
    return log_path

def wait_for(name, log_path, pattern, seconds):
    end = time.time() + seconds
    while time.time() < end:
        text = open(log_path).read()
        match = re.search(pattern, text)
        if match:
            return match
        if procs[name].poll() is not None:
            print(text[-4000:])
            raise RuntimeError(f'{name} stopped. Its log is above.')
        time.sleep(1)
    print(open(log_path).read()[-4000:])
    raise TimeoutError(f'{name} was not ready after {seconds} s. Its log is above.')

if USE_PRETEND_ROBOTS:
    for name, port in (('Red', 9001), ('Blue', 9002)):
        log = start(f'pretend-{name.lower()}', ['node', 'mock/mock-console.mjs', '--port', str(port), '--name', name], GAME)
        wait_for(f'pretend-{name.lower()}', log, 'Mock robot', 30)
    RED, BLUE = 'http://127.0.0.1:9001', 'http://127.0.0.1:9002'
else:
    SIM = '/opt/onboard/onboard-simulation'
    profile_path = f'{SIM}/profile.json'
    profile = json.load(open(profile_path))
    if 'browser' in profile:
        # Colab has no screen for the simulator to open a browser on. The Onboard guide
        # says to leave "browser" out when you open the Console yourself.
        profile.pop('browser')
        profile_path = f'{SIM}/profile-colab.json'
        json.dump(profile, open(profile_path, 'w'), indent=2)
    log = start('simulator', [f'{SIM}/.venv/bin/python', f'{SIM}/simulation/launch.py', '--profile', profile_path], SIM)
    RED = wait_for('simulator', log, r'Console origin: (\\S+)', 900).group(1)
    wait_for('simulator', log, r'Onboard simulation ready', 300)
    BLUE = None
print('Robot Console:', RED)
""", title=True)

code("""
# @title 6. Start the game server
args = ['node', 'server.mjs', '--red', RED, '--ko-degrees', str(KO_DEGREES)]
if BLUE:
    args += ['--blue', BLUE]
log = start('game', args, GAME)
wait_for('game', log, 'Gorino Robot Battle is running', 30)
print(f'Game server is running. A robot is knocked out when it tips more than {KO_DEGREES}°.')
""", title=True)

code("""
# @title 7. Open the game (Chrome, new tabs)
from google.colab import output
print('Scoreboard (referee):')
output.serve_kernel_port_as_window(8080, path='/')
print('Red controller:')
output.serve_kernel_port_as_window(8081, path='/')
if BLUE:
    print('Blue controller:')
    output.serve_kernel_port_as_window(8082, path='/')
""", title=True)

md("""
## Test checklist

In the **Red controller** tab, click **READY · Bipedal Walk**. Then use the keyboard:
**W / S** walk forward and back, **A / D** turn, **Q / E** step sideways, **C** charges, **Space** stops.
To watch the 3D robot, open **☰ → Show the robot's full Console**, then **Back to the game**.

| # | Do this | It passes if |
| --- | --- | --- |
| 1 | READY · Bipedal Walk | The controls appear, and in the full Console the robot stands on its own |
| 2 | W, then A and D | The 3D robot walks forward and turns the right way |
| 3 | Q / E | It steps sideways (or the right stick is hidden) |
| 4 | Hold W, then press Space | It stops |
| 5 | Walk around and watch the tilt number on the scoreboard | It moves. Note the biggest number: it should stay well below 55 |
| 6 | Set `KO_DEGREES = 5` in Settings, run Settings and cell 6 again, press **Start round**, walk hard | The game calls K.O. within a second (try 3 if nothing happens) |
| 7 | ☰ → **Cancel the robot's run** | The robot goes back on its stand, and READY works again |
| 8 | Press **C** (CHARGE) | Full speed ahead for 1.5 s, then it stops by itself |

Changing stance won't chain into a four-legged walk here: ending a run puts the simulated robot
back on its two-legged stand. To test four legs, use the organizers' four-legged profile.

If the **Red controller** says the robot has no hand-driven walk, the simulator profile from
the organizers doesn't include `manual_walk`. Ask them for one that does.
""")

code("""
# @title 8. Show the latest logs (if something looks wrong)
for name in procs:
    print(f'===== {name} =====')
    print(open(f'{LOGS}/{name}.log').read()[-2500:])
""", title=True)

code("""
# @title 9. Stop everything
for proc in procs.values():
    if proc.poll() is None:
        proc.terminate()
for proc in procs.values():
    try:
        proc.wait(60)
    except subprocess.TimeoutExpired:
        proc.kill()
print('Stopped.')
""", title=True)

notebook = {
    "nbformat": 4, "nbformat_minor": 0,
    "metadata": {
        "colab": {"provenance": [], "name": "gorino_sim_colab.ipynb"},
        "kernelspec": {"name": "python3", "display_name": "Python 3"},
        "language_info": {"name": "python"},
    },
    "cells": cells,
}
out = Path(__file__).resolve().parent / "gorino_sim_colab.ipynb"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(notebook, indent=1, ensure_ascii=False))
print(f"wrote {out} with {len(cells)} cells")
