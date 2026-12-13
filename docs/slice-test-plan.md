# Slice testing strategy

How a slice is proven once its phases are merged. This is the doc `.aiworkflowrc` names as
`test_phase.strategy`: the run loop's test phase is "read this and execute it", and nothing else
names it. Read it top to bottom and do what it says.

## What this phase proves, and what it does not

**3DHouse has no deployment.** There is no Jenkins job, no deploy repository and no production: a
push to `main` builds nothing and deploys nothing. So this phase proves the slice **locally**: the
suites, a look at the renders, and the live viewer where the slice changed what serves it. Then it
pushes `main`. There is no rollout to confirm and no deployed check, and there is no devlock:
nothing is occupied for the length of a check.

The live viewer is this environment's Vite dev server: port 5173, published through the
environment's edge as `https://viewer.<environment id>.home`, where the operator looks around in
the house. It is not a deployment; it serves the working tree.

## 0. Preconditions

The driver has ff-merged every code phase into `main`. Confirm the tree is clean
(`git status --short`) before starting. The spec repo (`../3DHouseSpecs`) is in `state.json`'s
`bases` too but is not checked: the driver keeps the slice's run files untracked there for the whole
run. A dirty tree here means an earlier phase left something behind, and that is a finding, not
something to tidy away.

Every `kc project` verb below runs from the repo root, because `kc project` is cwd-bound. Anything
else runs in the `modern-app` sidecar through `kc cexec modern-app …`, which runs its command in the
current directory, so the commands below say which directory they run from.

## 1. The suites

From the repo root:

```bash
kc project setup
kc project build
kc project lint
kc project test
(cd viewer && kc cexec modern-app pnpm test:interactions)
```

All five must be green. No gate is known red, so a failure is this slice's. A `kc project` verb
prints its output only on failure, so read its exit code directly and never through a pipe; its
full log's path is on its last line.

- `setup` installs the viewer's packages from the lockfile and Playwright's Chromium. It is a no-op
  unless the slice changed a dependency, and the steps after it need it when it did.
- `build` is `tsc --noEmit && vite build` (output in the gitignored `viewer/dist/`); `lint` is the
  type check alone. Each takes about a second.
- `test` is `pnpm check`, which parses and generates `model/house.yaml` without a browser and exits
  non-zero on any warning, then `pnpm screenshots`, which renders the default views headless and
  exits non-zero on any page or console error. About ten seconds.
- `pnpm test:interactions` drives the page with real mouse, keyboard and touch input and checks
  what the dimensions and the ruler show against `model/house.yaml` as written. The manifest does not
  declare it, so the per-phase gate never ran it: this is its first run on the slice. About half a
  minute; it ends with `all passed`.

Each suite starts its own Vite server on a free port, so none of them needs the dev server, and
none touches it.

## 2. Look at the renders

A slice whose diff touches neither `viewer/` nor `model/` skips this step.

`pnpm screenshots` in step 1 left its renders in `viewer/screenshots/NN-<view>.png` (gitignored).
Look at them with the Read tool, which shows a PNG as an image. Rendering is deterministic: the same
tree renders byte-identical PNGs. So the slice's renders are compared with those of the commit
before the slice, which the dispatch lists for this repo, and only the views that differ need a
look.

Render the commit before the slice, from the repo root (`<before>` is that commit):

```bash
git worktree remove --force /tmp/3dhouse-before 2>/dev/null; rm -rf /tmp/3dhouse-before /tmp/3dhouse-shots-before
git worktree add --detach /tmp/3dhouse-before <before>
kc cexec modern-app sh -c 'cd /tmp/3dhouse-before/viewer && pnpm install --frozen-lockfile && pnpm screenshots --out /tmp/3dhouse-shots-before'
```

`/tmp` is shared by this container and the sidecar. Then compare, by view name, from `viewer/`:

```bash
for f in screenshots/*.png; do
  v=${f#screenshots/??-}; b=$(ls /tmp/3dhouse-shots-before/??-"$v" 2>/dev/null)
  if [ -z "$b" ]; then echo "new      $v"; elif cmp -s "$f" "$b"; then echo "same     $v"; else echo "changed  $v"; fi
done
for b in /tmp/3dhouse-shots-before/*.png; do
  v=${b#/tmp/3dhouse-shots-before/??-}; ls screenshots/??-"$v" >/dev/null 2>&1 || echo "gone     $v"
done
```

A `same` view is one the slice did not change. For each `changed` view, read both images, the
slice's and the one before it, and say what changed; read a `new` view on its own, and account for a
`gone` one. A change the slice set out to make is evidence for its criterion. A change it did not set
out to make is a finding.

Then look closely at what the slice is about, since the default views are fixed viewpoints and may
not frame it. From `viewer/`, render what it changed into a directory of its own:

```bash
kc cexec modern-app pnpm screenshots --out /tmp/3dhouse-shots-slice --only inspect-<id>,room-<room id>
kc cexec modern-app pnpm screenshots --out /tmp/3dhouse-shots-slice --camera <x,y,z> --target <x,y,z>
```

`inspect-<id>` frames an element or a room with its dimensions; `room-<id>` stands in a room;
`--camera` and `--target` give any close-up, in plan centimetres with `z` up. The header of
`viewer/scripts/screenshots.ts` lists every view. A model change traced from a drawing is set beside
that drawing in `assets/`: read both, and render `drawing-<level>` or `drawing-elevations`, which lay
the drawing under the model, so a wall off its drawn line shows. A model change from the operator's
description is checked against the description's numbers in the `inspect-` view's dimension labels.

What a look checks:

- The house is there and whole: no blank or black canvas, no wall, slab, roof or opening missing.
- Nothing pokes through a roof or a wall, and no surface is striped or speckled where two faces
  coincide (z-fighting).
- Openings are cut through their wall, with the frame, panel divisions and shape the model gives
  them.
- Outside the room the camera stands in, the house is a ghost: faint surfaces of one colour, thin
  black edge lines, doors and windows in their own colour.
- Labels and dimension lines are readable, and dimensions show as approximate (≈).

The render nits `plan.md` lists as still open are known, and not this slice's finding unless the
slice set out to fix one.

Clean up, from the repo root:

```bash
git worktree remove --force /tmp/3dhouse-before
rm -rf /tmp/3dhouse-shots-before /tmp/3dhouse-shots-slice
```

## 3. The live viewer

Only when the slice changes what serves the live viewer: `viewer/vite.config.ts`,
`viewer/index.html`, anything under `viewer/src/page/`, `viewer/package.json` or
`viewer/pnpm-lock.yaml`. The suites run the same page with hot reload off, on a server of their own;
the dev server's public host and its hot reload back through the edge are the one thing they do not
run.

First, from anywhere, make sure the port is free:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/
```

`000` means free. Anything else means a dev server is already up, the operator's or another
session's: leave it alone, and report this check as *not verified*, naming the held port.

Boot it in the sidecar, from `viewer/`:

```bash
kc cexec modern-app sh -c 'setsid nohup node_modules/.bin/vite > /tmp/3dhouse-viewer-dev.log 2>&1 < /dev/null & echo $! > /tmp/3dhouse-viewer-dev.pid'
timeout 60 sh -c 'until curl -sf -o /dev/null http://localhost:5173/; do sleep 1; done'
```

It answers within a few seconds. The pid file is written from inside the sidecar, and it is the
server's own pid: `node_modules/.bin/vite` execs node, and `setsid` makes it the leader of its own
process group.

Load it through the edge in a headless browser, from `viewer/`:

```bash
kc cexec modern-app node -e '
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  const errors = []; let hmr = false;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); if (/\[vite\] connected/.test(m.text())) hmr = true; });
  await page.goto(`https://viewer.${process.env.KUBECODER_ENVIRONMENT_ID}.home/`);
  await page.waitForFunction(() => window.__viewer?.ready === true, null, { timeout: 60000 });
  await page.waitForTimeout(3000);
  const source = await page.evaluate(() => window.__viewer.source);
  console.log(JSON.stringify({ source, hmr, errors }));
  await browser.close();
  process.exit(errors.length || !hmr ? 1 : 0);
})();'
```

It prints `{"source":"model","hmr":true,"errors":[]}` and exits 0: the page loaded
`model/house.yaml` through the public host, hot reload connected back through the edge, and the page
logged no error. Anything else is a finding; `/tmp/3dhouse-viewer-dev.log` has the server's side.

Stop it, whatever the check found, from anywhere:

```bash
kc cexec modern-app sh -c 'kill -- -$(cat /tmp/3dhouse-viewer-dev.pid)'
timeout 15 sh -c 'while kill -0 $(cat /tmp/3dhouse-viewer-dev.pid) 2>/dev/null; do sleep 0.5; done'
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/
rm -f /tmp/3dhouse-viewer-dev.pid /tmp/3dhouse-viewer-dev.log
```

The `curl` prints `000`: the port is free again. Stop it by the pid file and nothing else. Killing
the local `cexec` client does not reach a process it started in the sidecar, and the pod is one PID
namespace, so a `pgrep -f` pattern matches the `cexec … pgrep` client itself.

## 4. Push

Pushing is this phase's job. The driver ff-merges locally and never pushes a code phase, then checks
before the doc phase that every repo in `state.json`'s `bases` reached `origin`. Push each one once
steps 1 to 3 are green, honouring any repo named in `plan.md`'s `## Push holds`:

```bash
git push origin main
```

A rejected push means a commit landed on `origin/main` first: `git fetch`, `git rebase origin/main`,
run step 1 again on the rebased head, and push. Never force. Nothing follows the push: there is no
build to wait for and no rollout to confirm.

## 5. Check off `verification.json`

Mark each acceptance criterion with the evidence that settled it: the command run and what it
returned, or the render looked at (its view name) and what it showed. A criterion nothing in steps
1 to 3 exercised has not passed by inspection. It is either an untested criterion (a finding) or a
check this doc is missing.

Renders are evidence by description only. They stay in the gitignored `viewer/screenshots/` and in
`/tmp`, and no render is committed.

## Findings

Blocking findings come back as appended phases. Findings below the bar go in the close-out report for
the operator to triage. A check that cannot run at all (a port already held, a sidecar that does not
answer) is reported as *not verified*, never as passed. The phase may end with a criterion unproven
if it says so. It may not end with one assumed.

## The operator gate

The operator's gate is the close-out report, after the run.
