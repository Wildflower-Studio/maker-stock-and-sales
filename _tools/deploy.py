"""Build the app and put it on Cloudflare Pages, then check the address serves that build.

Run from the business folder:
  python3 _tools/deploy.py setup     once: create the Pages project named in config (receipt_app.hosting)
  python3 _tools/deploy.py test      build, then deploy to the test address (https://test.<project>.pages.dev),
                                     for a test phone. No checks run first
  python3 _tools/deploy.py live      build, run the automated checks, then deploy to the home address
                                     (receipt_app.hosting.home_url) for the selling phone
  options:
    --no-build       deploy dist/ as it is (for example the build already tested)
  A look being tried (receipt_app.brand.trial_colors in config) goes only into test builds; live builds
  always use receipt_app.brand.colors. Remove trial_colors to end the trial, or move them into colors to adopt it.
    --skip-checks    live only: skip the automated checks (about two minutes)

Needs Cloudflare's command line tool, wrangler, run through `npx wrangler` (fetched on first use), and a
one-time `npx wrangler login` by the account owner in the browser. Deploys are uploads of dist/; no git
connection to Cloudflare. Each address keeps its own records on a phone: a phone's data lives with the
address it was installed from, so the selling phone uses only the home address.

After a live deploy: open the existing home screen icon twice with signal and check the build number at the
bottom of More; then commit and tag the version (`git tag v<version>`).

Prints what it did, or `fail: <why>` and exits 1.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
configs = list(ROOT.glob("*/config/app.config.json"))
if len(configs) != 1:
    sys.exit(f"fail: expected one */config/app.config.json, found {len(configs)}")
CONFIG = json.loads(configs[0].read_text())
APP = CONFIG["receipt_app"]
HOST = APP.get("hosting") or {}
DASH = configs[0].parent.parent
DIST = DASH / APP.get("build_dir", "src/receipt-mvp/dist/")
TEST = DASH / "src/receipt-mvp/test/offline_test.mjs"


def fail(why):
    sys.exit("fail: " + why)


def run(cmd, **kw):
    print("$ " + " ".join(cmd))
    return subprocess.run(cmd, cwd=ROOT, **kw)


def wrangler(*args):
    if not shutil.which("npx"):
        fail("npx not found (install Node.js)")
    r = run(["npx", "--yes", "wrangler@4", *args])
    if r.returncode != 0:
        fail("wrangler " + args[0] + " failed (signed in? run `npx wrangler login` once)")


def build_id():
    m = re.search(r'const VERSION = "([0-9a-f]+)"', (DIST / "sw.js").read_text())
    return m.group(1) if m else None


def served_id(url):
    req = urllib.request.Request(url.rstrip("/") + "/sw.js?check=" + str(int(time.time())), headers={"User-Agent": "deploy-check"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            m = re.search(r'const VERSION = "([0-9a-f]+)"', r.read().decode("utf-8", "replace"))
            return m.group(1) if m else None
    except Exception:
        return None


def main():
    args = sys.argv[1:]
    if not args or args[0] not in ("setup", "test", "live"):
        sys.exit(__doc__)
    what = args[0]
    project = HOST.get("cloudflare_project")
    if not project:
        fail("receipt_app.hosting.cloudflare_project is not set in config")
    if what == "setup":
        # --force: create it on classic Pages (newer wrangler otherwise tries Workers hosting, which has no branch addresses)
        r = run(["npx", "--yes", "wrangler@4", "pages", "project", "create", project, "--production-branch=main", "--force"], capture_output=True, text=True)
        out = (r.stdout or "") + (r.stderr or "")
        if r.returncode != 0 and "already exists" not in out:
            print(out)
            fail("could not create the project (signed in? run `npx wrangler login` once)")
        print(f"project {project} {'already exists (nothing to do)' if r.returncode else 'created'}: production https://{project}.pages.dev, test https://{HOST.get('test_branch', 'test')}.{project}.pages.dev")
        print("next: in the Cloudflare dashboard add the custom domain from receipt_app.hosting.home_url to this project")
        return
    if "--no-build" not in args:
        env = dict(os.environ, MAKER_TRIAL="1" if what == "test" else "0")   # trial colours only on the test address
        r = run([sys.executable, "_tools/build_receipt_app.py"], env=env)
        if r.returncode != 0:
            fail("build failed")
    bid = build_id()
    if not bid:
        fail("no build in " + str(DIST))
    if what == "live" and "trial colours" in (DIST / "theme.css").read_text():
        fail("dist/ holds a test build with trial colours; run `deploy.py live` without --no-build")
    if what == "live" and "--skip-checks" not in args:
        out = Path("/tmp/maker-deploy-check")
        shutil.rmtree(out, ignore_errors=True)
        r = run(["node", str(TEST), str(out)], capture_output=True, text=True)
        tail = (r.stdout or "").strip().splitlines()[-3:]
        print("\n".join(tail))
        if r.returncode != 0:
            fail("automated checks failed; nothing deployed (output in the lines above, full run: node " + str(TEST.relative_to(ROOT)) + " /tmp/x)")
        # the checks rebuild into their own folder; dist/ is unchanged, but confirm
        if build_id() != bid:
            fail("dist/ changed during the checks; run again")
    branch = "main" if what == "live" else HOST.get("test_branch", "test")
    wrangler("pages", "deploy", str(DIST), f"--project-name={project}", f"--branch={branch}", "--commit-dirty=true")
    urls = [HOST.get("home_url")] if what == "live" and HOST.get("home_url") else []
    urls.append(f"https://{project}.pages.dev" if what == "live" else f"https://{branch}.{project}.pages.dev")
    for url in urls:
        got = None
        for _ in range(6):
            got = served_id(url)
            if got == bid:
                break
            time.sleep(5)
        print(f"{url}: {'serves build ' + bid if got == bid else 'not serving it yet (got ' + str(got) + ')'}")
    print(f"deployed build {bid} ({APP.get('version')}) to {what}")
    if what == "live":
        print(f"next: open the home screen icon twice, check build {bid} on More; commit and `git tag v{APP.get('version')}`")


if __name__ == "__main__":
    main()
