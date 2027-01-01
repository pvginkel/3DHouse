# Slice testing strategy

How a slice is proven once its phases are merged. This is the doc `.aiworkflowrc` names as
`test_phase.strategy`: the run loop's test phase is "read this and execute it", and nothing else
names it. Read it top to bottom and do what it says.

## What this phase proves, and what it does not

**A push of `main` deploys the site.** It runs the Jenkins job `3DHouse` (the `Jenkinsfile`): the
backend's and the frontend's suites in a Kubernetes Job, the images `3dhouse` and `3dhouse-ui`, and
a commit pinning both into `config/prd/values.yaml` of the deploy repo, `../3DHouseDeploy`. Argo CD's
Application `3dhouse-prd` syncs that commit on its own: its PreSync hook applies 3DHouseDeploy's
Terraform (the database, the photo bucket, the Keycloak client), then the chart rolls the site at
`https://3dhouse.ginbov.nl`. So this phase proves the slice here first, the suites, a look at the
renders and the live viewer, then pushes in the order of step 4 and checks the deployed site. There
is one stage, prd, and no dev instance, so there is no devlock.

The live viewer is the frontend's Vite dev server in this environment: port 5173, published through
the environment's edge as `https://viewer.<environment id>.home`, whose `/viewer/` is the viewer's
dev page on `model/house.yaml`, with no login, where the operator looks around in the house. It is
not a deployment: it serves the working tree, and the production build has no such page.

No run can check the owner's own sign-in: no environment holds the operator's credentials. The
deployed check stops at Keycloak's login form, and the owner's sign-in is the operator's, after the
run.

## 0. Preconditions

The driver has ff-merged every code phase into `main` of each repo in `state.json`'s `bases`: this
repo, and `../3DHouseDeploy` and `/work/scratch/ArgoCDDeploy` where the slice changed them. Confirm
each tree is clean (`git status --short`) before starting. The spec repo (`../3DHouseSpecs`) is in
`bases` too but is not checked: the driver keeps the slice's run files untracked there for the whole
run. A dirty tree means an earlier phase left something behind, and that is a finding, not something
to tidy away.

Every `kc project` verb below runs from its repo's root, because `kc project` is cwd-bound. Anything
else runs in the `modern-app` sidecar through `kc cexec modern-app …`, which runs its command in the
current directory, so the commands below say which directory they run from.

## 1. The suites

From the repo root:

```bash
kc project setup
kc project build
kc project lint
kc project test
```

All four must be green. No gate is known red, so a failure is this slice's. A `kc project` verb
prints its output only on failure, so read its exit code directly and never through a pipe; its
full log's path is on its last line.

- `setup` syncs the root's and the backend's Python from their locks, writes the backend's `.env`
  and `.env.test` for the environment's Postgres and S3 where they are missing, creates and migrates
  the dev database, installs the frontend's packages and Playwright's Chromium, and generates the
  API client and the route tree.
- `build` is the frontend's `pnpm build`: `pnpm viewer:check` on `model/house.yaml`, which stops it
  on any warning, then Vite's production build, then `pnpm check` (ESLint, the type check and knip),
  as CI's frontend suite and the frontend image's build run it.
- `lint` is the root's Ruff; the backend's Ruff, mypy and vulture; the frontend's `pnpm check`.
- `test` is the backend's pytest, against the environment's Postgres and S3; then the frontend's
  `pnpm viewer:check`, which parses and generates `model/house.yaml` without a browser and exits
  non-zero on any warning, `pnpm viewer:screenshots`, which renders the default views headless and
  exits non-zero on any page or console error, `pnpm viewer:interactions`, which drives the viewer's
  dev page with real mouse, keyboard and touch input and checks what the dimensions and the ruler
  show, and where notes are pinned, against `model/house.yaml` as written, and the Playwright suite,
  the site's pages on a backend of its own. A few minutes in all.

Each viewer suite starts its own Vite server on a free port, so none of them needs the dev server,
and none touches it. Nor do they need a backend: they set `SKIP_BACKEND_PROBE=true`, which leaves
the template's check for one, and its `[vite] Unable to reach backend` line, out of their server.

Where the slice changed `../3DHouseDeploy` or `/work/scratch/ArgoCDDeploy`, run from each one's
root:

```bash
kc project lint
kc project test
```

Both green. 3DHouseDeploy's render the chart for prd and plan its Terraform against mocked
providers; ArgoCDDeploy's render the registry's Applications.

## 2. Look at the renders

A slice whose diff touches none of `frontend/viewer/`, `model/`, `frontend/package.json` and
`frontend/pnpm-lock.yaml` skips this step.

`pnpm viewer:screenshots` in step 1 left its renders in `frontend/viewer/screenshots/NN-<view>.png`
(gitignored). Look at them with the Read tool, which shows a PNG as an image. Rendering is
deterministic: the same tree on the same Chromium build renders byte-identical PNGs. So the slice's
renders are compared with those of the commit before the slice, which the dispatch lists for this
repo, and only the views that differ need a look.

Render the commit before the slice, from the repo root (`<before>` is that commit):

```bash
git worktree remove --force /tmp/3dhouse-before 2>/dev/null; rm -rf /tmp/3dhouse-before /tmp/3dhouse-shots-before
git worktree add --detach /tmp/3dhouse-before <before>
kc cexec modern-app sh -c 'cd /tmp/3dhouse-before/frontend && pnpm install --frozen-lockfile && pnpm viewer:screenshots --out /tmp/3dhouse-shots-before'
```

A `<before>` from before the viewer moved into the frontend holds `viewer/` and no
`frontend/viewer/`, with a Playwright of its own, 1.66, where the frontend pins 1.60. Their two
Chromium builds anti-alias label edges differently, which leaves 7 of the 18 default views a few
hundred pixels apart with nothing else changed. Render such a commit on the frontend's Playwright
instead of the last command above, so that the comparison shows the slice and not the browser:

```bash
PW=$(python3 -c 'import json; print(json.load(open("frontend/package.json"))["devDependencies"]["playwright"])')
kc cexec modern-app sh -c "cd /tmp/3dhouse-before/viewer && pnpm install --frozen-lockfile && pnpm add -D playwright@$PW && pnpm screenshots --out /tmp/3dhouse-shots-before"
```

`/tmp` is shared by this container and the sidecar. Then compare, by view name, from
`frontend/viewer/`:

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
not frame it. From `frontend/`, render what it changed into a directory of its own:

```bash
kc cexec modern-app pnpm viewer:screenshots --out /tmp/3dhouse-shots-slice --only inspect-<id>,room-<room id>
kc cexec modern-app pnpm viewer:screenshots --out /tmp/3dhouse-shots-slice --camera <x,y,z> --target <x,y,z>
```

`inspect-<id>` frames an element or a room with its dimensions; `room-<id>` stands in a room;
`--camera` and `--target` give any close-up, in plan centimetres with `z` up. The header of
`frontend/viewer/scripts/screenshots.ts` lists every view. A model change traced from a drawing is
set beside that drawing in `assets/`: read both, and render `drawing-<level>` or
`drawing-elevations`, which lay the drawing under the model, so a wall off its drawn line shows. A
model change from the operator's description is checked against the description's numbers in the
`inspect-` view's dimension labels.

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

Only when the slice changes what serves the live viewer: `frontend/vite.config.ts`,
`frontend/viewer/index.html`, anything under `frontend/viewer/src/page/`, `frontend/package.json`,
`frontend/pnpm-lock.yaml` or `.kubecoder/config.yaml`. The suites run the same page with hot reload
off, on a server of their own; the dev server's public host and its hot reload back through the edge
are the one thing they do not run.

First, from anywhere, make sure the port is free:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5173/
```

`000` means free. Anything else means a dev server is already up, the operator's or another
session's: leave it alone, and report this check as *not verified*, naming the held port.

Boot it in the sidecar, from `frontend/`:

```bash
kc cexec modern-app sh -c 'setsid nohup node_modules/.bin/vite --host --port 5173 > /tmp/3dhouse-viewer-dev.log 2>&1 < /dev/null & echo $! > /tmp/3dhouse-viewer-dev.pid'
timeout 60 sh -c 'until curl -sf -o /dev/null http://localhost:5173/viewer/; do sleep 1; done'
```

It answers within a few seconds. These are `pnpm dev`'s flags. The pid file is written from inside
the sidecar, and it is the server's own pid: `node_modules/.bin/vite` execs node, and `setsid` makes
it the leader of its own process group.

Load the dev page through the edge in a headless browser, from `frontend/`:

```bash
kc cexec modern-app node -e '
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = []; let hmr = false;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); if (/\[vite\] connected/.test(m.text())) hmr = true; });
  await page.goto(`https://viewer.${process.env.KUBECODER_ENVIRONMENT_ID}.home/viewer/`);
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

## 4. Push and deploy

Pushing is this phase's job. The driver ff-merges locally and never pushes a code phase, then checks
before the doc phase that every repo in `state.json`'s `bases` reached `origin`. Push once steps 1 to
3 are green, honouring any repo named in `plan.md`'s `## Push holds`, in this order: 3DHouseDeploy,
3DHouse, ArgoCDDeploy. A repo the slice did not change is skipped. The spec repo deploys nothing and
is pushed with the others (`git push origin main`).

Whether the site is deployed yet decides two waits below. Read it, from anywhere:

```bash
kc cexec iac kubectl --context prd get application -n argocd-prd 3dhouse-prd
```

`NotFound` means this is the first deploy: no Application follows 3DHouseDeploy until ArgoCDDeploy's
registry entry is pushed, last.

### 4.1 3DHouseDeploy: landed, its Terraform planned first

Argo CD applies whatever reaches 3DHouseDeploy's `main`, its Terraform included. So a commit that
changes anything under `terraform/`, or a `config/<stage>/*.tfvars`, reaches that `main` only at a
SHA a plan Job has read. Any other commit, CI's image pins among them, needs no plan Job, since the
hook's Terraform reads nothing else (github:pvginkel/Ansible `docs/runbooks/oidc-client.md`, "Add an
OIDC client to an app"). Running the plan Job is a production write, and this project holds none: it
is the operator's.

From `../3DHouseDeploy`:

```bash
git fetch
git log --oneline main..origin/main
```

Commits listed there landed after the slice began, CI's pins among them: rebase onto them
(`git rebase origin/main`), and run step 1's `kc project lint` and `test` there again on the rebased
head. Then read which of the slice's changes need a plan:

```bash
git diff --name-only --no-renames origin/main main -- terraform 'config/*/*.tfvars'
```

**It names no file**: nothing of the slice's needs a plan. Land the commits at once with `git push
origin main`, `<SHA>` below being `git rev-parse main`, and go on to this section's last paragraph,
which follows them into Argo CD. A push that is refused means `origin/main` moved: start this
section again.

**It names a file**: put the commits on a topic branch, `slice-<NNN>` with the slice's number:

```bash
git push origin main:refs/heads/slice-<NNN>
git rev-parse main
```

Hand back `action`. Its `summary` asks the operator to run, from an environment with the prd-write
kubeconfig, github:pvginkel/Ansible `docs/runbooks/argocd.md` § Planning a stage's Terraform as its
hook applies it, with `REPO=3DHouseDeploy APP_PATH= STAGE=prd NS=3dhouse-prd BRANCH=slice-<NNN>`, the
`REV` it resolves being the full SHA just printed, which the summary names. Its `paste_back` asks for
the log's `presync:` lines from `presync: planning against` on, and the Job's exit code.

The round after the operator's answer finds the paste-back in `plan.md`'s rulings section. Steps 1
to 3 stand from the round that asked when no repo's `main` has moved since and `verification.json`
holds their verdicts; otherwise run them again first. Read the plan:

- exit code `0`, and the last line `presync: plan only: nothing was applied and no volume was
  reattached`;
- `presync: planning against argocd/3DHouseDeploy/prd/terraform.tfstate: nothing is applied`;
- one `presync:   <address>: <action>` line per change, and each is a change the slice's commits
  there set out to make. The first deploy's plan creates and does nothing else. A `destroy` or a
  `replace` no phase asked for is a finding, and the commit does not land.

A plan that reads as it should lands at that very SHA, from `../3DHouseDeploy`:

```bash
git ls-remote origin refs/heads/slice-<NNN>
git push origin <SHA>:refs/heads/main
git push origin --delete slice-<NNN>
```

The `ls-remote` shows the topic branch still at the planned SHA. The push to `main` is a
fast-forward and never forced: one that is refused means `origin/main` moved after the plan, so the
commit is rebased, its gates run, and it goes to the topic branch and the operator's plan again.

When `3dhouse-prd` exists, follow the landed commit into Argo CD before pushing 3DHouse, its
Terraform applied and the chart rolled:

```bash
track_build.py --deploy 3DHouseDeploy main <SHA>
```

### 4.2 3DHouse: the build

From the repo root:

```bash
git push origin main
git rev-parse main
```

A rejected push means a commit landed on `origin/main` first: `git fetch`, `git rebase origin/main`,
run step 1 again on the rebased head, and push. Never force.

The push starts the job `3DHouse`. Wait on it with `kubecoder:track-build`'s waiter, which runs for
many minutes, so run it the way this session runs a long command:

```bash
track_build.py 3DHouse --hash <pushed SHA> --diagnose
```

On the first deploy add `--no-follow-argocd`, since nothing follows the pin commit until step 4.3;
otherwise the waiter also follows `3dhouse-prd`'s roll of it. The build is green when its stages
`Test`, `Build 3dhouse image`, `Build 3dhouse-ui image` and `Write image pins` all are; its
description gives the suites' counts (`exit=0; backend …; frontend …; frontend-preview …`). A red
build is a finding, the waiter's `--diagnose` output its evidence. The pin commit is
`ci: image pins from 3DHouse #<n>` on 3DHouseDeploy's `main`, `<n>` the build's number. Bring the
local clone up to it, from `../3DHouseDeploy`:

```bash
git fetch && git merge --ff-only origin/main
git log -1 --format='%H %s' origin/main
```

### 4.3 ArgoCDDeploy: the registry entry

Only when the slice changed ArgoCDDeploy, as the first deploy does with the entry `3dhouse`. Other
projects commit to its `main` too. From `/work/scratch/ArgoCDDeploy`:

```bash
git fetch
git log --oneline main..origin/main
```

Commits listed there landed after the slice began: `git rebase origin/main`, and run step 1's
`kc project lint` and `test` there again on the rebased head. Then:

```bash
git push origin main
git rev-parse main
track_build.py --deploy ArgoCDDeploy main <pushed SHA>
track_build.py AaC/ArgoCDDeploy --hash <pushed SHA>
```

The first waiter follows `releases`, whose sync creates `3dhouse-prd`. The push also runs the
architecture job `AaC/ArgoCDDeploy`, which the second follows. On the first deploy, `3dhouse-prd`
then syncs on its own: the PreSync hook applies the Terraform the operator's plan read, then the
chart rolls on the pinned images. Follow that, with room for the first Terraform apply:

```bash
track_build.py --deploy 3DHouseDeploy main <pin commit SHA> --roll-timeout 1200
```

## 5. The deployed check

After the last push that deploys. Every command runs from anywhere unless it says otherwise.

**Argo CD.** The Application is Synced and Healthy on the pin commit, and the pod runs the build's
images:

```bash
kc cexec iac kubectl --context prd get application -n argocd-prd 3dhouse-prd -o jsonpath='{.status.sync.status} {.status.health.status} {.status.sync.revision}{"\n"}'
kc cexec iac kubectl --context prd get deploy -n 3dhouse-prd 3dhouse -o jsonpath='{.status.readyReplicas} {range .spec.template.spec.initContainers[*]}{.image} {end}{range .spec.template.spec.containers[*]}{.image} {end}{"\n"}'
```

The first prints `Synced Healthy <pin commit SHA>`; the second `1`, then
`registry:5000/3dhouse:<n>` (the migration's init container and the backend) and
`registry:5000/3dhouse-ui:<n>`. The init container migrated the database before the backend
started, and the backend is ready only when its bucket, `3dhouse-prd-attachments`, answers, so a
ready pod shows the Terraform's database and bucket in place.

**The site, public, on the pushed commit:**

```bash
dig +short @1.1.1.1 3dhouse.ginbov.nl
echo | openssl s_client -connect 3dhouse.ginbov.nl:443 -servername 3dhouse.ginbov.nl 2>/dev/null | openssl x509 -noout -issuer -ext subjectAltName
curl -fsS https://3dhouse.ginbov.nl/version.json
curl -fsS https://3dhouse.ginbov.nl/viewer/ | grep -o -e '<div id="root">' -e '<div id="viewer">'
```

- A public resolver resolves the name (the wildcard `*.ginbov.nl` to `ginbov.nl.` and its address).
- The certificate's issuer is Let's Encrypt (`O=Let's Encrypt`), its subject alternative name
  `DNS:3dhouse.ginbov.nl`. A new name's certificate may still be on its way at the first handshake,
  so one that shows another certificate is checked once more after the rest of this step; a second
  is a finding.
- `version.json` names the 3DHouse commit step 4.2 pushed, `{"version": "<pushed SHA>"}`: the
  frontend image was built from it, and the build's `@preview` spec proved that its production build
  carries that commit's house and drawings.
- `/viewer/` answers with the site's own page, and not the viewer's dev page: the `grep` prints
  `<div id="root">` alone, and no `<div id="viewer">`. The dev page shows the house with no login,
  so the production build has none.

**A visitor who is not signed in is sent to the owner's login.** From `frontend/`:

```bash
kc cexec modern-app node -e '
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("https://3dhouse.ginbov.nl/");
  await page.waitForURL(/^https:\/\/auth\.ginbov\.nl\/realms\/homelab\/protocol\/openid-connect\/auth\?/, { timeout: 30000 });
  await page.waitForLoadState("load");
  const params = new URL(page.url()).searchParams;
  const form = await page.locator("#kc-form-login").count();
  const error = await page.locator("#kc-error-message").count();
  console.log(JSON.stringify({ client: params.get("client_id"), redirect: params.get("redirect_uri"), form, error }));
  await browser.close();
  process.exit(form === 1 && error === 0 ? 0 : 1);
})();'
```

It prints
`{"client":"3dhouse","redirect":"https://3dhouse.ginbov.nl/api/auth/callback","form":1,"error":0}`
and exits 0: the site's page asked the backend who is signed in, got a 401, and went through the
backend's login to Keycloak's realm `homelab`, which shows its login form for the client `3dhouse`.
Keycloak's error page, an unknown client or a redirect address the client does not allow, has
`#kc-error-message` and no form, and is a finding.

**A share link's address asks for no login.** A visitor who is not signed in and opens `/s/` with a
token no link has sees the page saying the link does not work, and is never sent to the login. From
`frontend/`:

```bash
kc cexec modern-app node -e '
const { chromium } = require("playwright");
const { randomBytes } = require("crypto");
(async () => {
  const token = randomBytes(32).toString("base64url");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const logins = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/login") || request.url().startsWith("https://auth.ginbov.nl/")) logins.push(request.url());
  });
  const self = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/self");
  const share = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/share/${token}`);
  await page.goto(`https://3dhouse.ginbov.nl/s/${token}`);
  const statuses = { self: (await self).status(), share: (await share).status() };
  await page.getByText("This link does not work").waitFor({ timeout: 30000 });
  await page.waitForLoadState("networkidle");
  const stayed = new URL(page.url()).pathname === `/s/${token}`;
  console.log(JSON.stringify({ ...statuses, stayed, logins: logins.length }));
  await browser.close();
  process.exit(statuses.self === 401 && statuses.share === 404 && stayed && logins.length === 0 ? 0 : 1);
})();'
```

It prints `{"self":401,"share":404,"stayed":true,"logins":0}` and exits 0: the page asked who is
signed in and got a 401, asked the token's API and got a 404, said the link does not work, and
stayed on its address with no request for the login once the network had gone quiet.

**The token's API answers 404 to a made-up token, and the owner's API still asks for the login:**

```bash
TOKEN=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
curl -s -o /dev/null -w '%{http_code}\n' "https://3dhouse.ginbov.nl/api/share/$TOKEN"
curl -s -o /dev/null -w '%{http_code}\n' https://3dhouse.ginbov.nl/api/layers
curl -s -o /dev/null -w '%{http_code}\n' https://3dhouse.ginbov.nl/api/share-links
```

The first prints `404`, the other two `401`.

No run makes a link on the live site: only the owner makes one, and no environment signs in as the
owner. A live link opened by a browser not signed in, showing the house with its layers alone and no
control that writes, and its address showing the page that says the link does not work once the link
is deleted, is the operator's check, after the run.

## 6. Check off `verification.json`

Mark each acceptance criterion with the evidence that settled it: the command run and what it
returned, or the render looked at (its view name) and what it showed. A criterion nothing in steps
1 to 5 exercised has not passed by inspection. It is either an untested criterion (a finding) or a
check this doc is missing.

Renders are evidence by description only. They stay in the gitignored
`frontend/viewer/screenshots/` and in `/tmp`, and no render is committed.

## Findings

Blocking findings come back as appended phases. Findings below the bar go in the close-out report for
the operator to triage. A check that cannot run at all (a port already held, a sidecar that does not
answer) is reported as *not verified*, never as passed. The phase may end with a criterion unproven
if it says so. It may not end with one assumed.

A finding that needs a change to 3DHouseDeploy's Terraform after the slice's commits there have
landed goes to the close-out report: it lands only through the operator's plan Job (`CLAUDE.md` §
The deploy repo).

## The operator gate

The operator's gate is the close-out report, after the run.
