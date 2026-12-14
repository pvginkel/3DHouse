# Change discipline

The rules every change in this repo obeys. This is the doc `.aiworkflowrc` names as
`design_philosophy`: it is handed to every `code-writer`, `code-reviewer`, `plan-writer` and
`plan-reviewer` the pipeline dispatches, and it is what a reviewer cites when sending work back.

The design is not here. It is in [`plan.md`](plan.md), the project's spec, and in
[`house-format.md`](house-format.md), the format of the house file.

## plan.md's Decisions bind

The numbered Decisions at the end of `plan.md` are rulings, not suggestions. A plan or an
implementation that disagrees with one is wrong, however convenient, and changing one is the
operator's call, never a plan's or an implementation's. Each is cited below by `plan.md`'s own
number where it bears. Decision 2 is the one about the site: a share link's recipient reads only,
and adds no photo, note or comment.

The same holds for what `plan.md` lists as still open, not yet answered by the operator (which way
is north, the values marked `GUESS`, and the rest of that list). A slice that meets one asks; it does
not settle it in the model or in code.

## The house is data

The house is `model/house.yaml`, in centimetres, in the format of `house-format.md`, using the
drawings' own numbers, and the viewer generates every mesh from it (`plan.md`, "Core decision"). No
mesh file, no modelling tool, no geometry placed by hand in code: a change to the house is an edit of
that file, and every change is a git diff.

- **The file stays in git and changes through Claude.** The site gets no model editor (Decision 1),
  and no slice builds the groundwork for one.
- **Nr 46 alone** (Decision 3). The other two houses of the drawing set are left out completely: not
  modelled, not stubbed, not mirrored in. Nr 46 is built as drawn, not mirrored (Decision 4).
- **The viewer knows the format, not the house.** No id, dimension or special case of nr 46 goes into
  viewer code. What the house needs and the format cannot say becomes a field of the format.
- **`house-format.md` is the contract between the model and the viewer.** A field is added as an
  optional one and documented there in the same commit; the meaning of an existing field never
  changes silently. The parser (`frontend/viewer/src/house/`) and the doc say the same.
- **The file says where its numbers come from.** A value that is a guess, or scaled off a drawing
  rather than read from a dimension chain, carries a YAML comment saying so. Ids are stable and
  readable, named in Dutch as the drawings name rooms and facades: the operator refers to elements by
  them.
- Millimetre accuracy is not the goal. The viewer shows every dimension as approximate (≈).

## The viewer is a library with thin pages around it

The viewer, `frontend/viewer/`, is plain TypeScript and three.js, and two thin pages use it: the
site's home page (`HouseView`, `frontend/src/components/house/house-view.tsx`) and the dev page
(`frontend/viewer/src/page/`) that the viewer's suites drive. That holds while:

- `frontend/viewer/src/index.ts` is its public API. `createViewer` is handed its container, a parsed
  house and its options, asset URLs among them. The viewer itself (`src/viewer/`, `src/build/`,
  `src/geom/`, `src/house/`) knows nothing of a page, of where the house file comes from, of a
  backend or of a UI framework.
- Where the house comes from belongs to the page: on the site, `frontend/src/lib/house.ts`; on the
  dev page, `src/page/`, with hot reload, URL parameters and the test hook `window.__viewer`. The
  toolbar and the plan inset (`src/ui/`) drive the viewer through the public API alone, and both
  pages mount them.

How the house looks is the operator's to judge: `plan.md`'s Viewer section describes the ghost view,
navigation and measuring, and every behaviour it lists is a setting in code that changes at the
operator's word. A change to the look that the slice did not ask for is a question for the operator,
not a choice made in code.

## No photo of the house in any repository

3DHouse is public on GitHub. No photo of the house goes into a repository, this one or the spec
repo. A photo read from production is looked at and never committed, and never written into a
fixture, a test or a screenshot that is committed. Fixtures and examples are invented, as
`frontend/viewer/fixtures/house.yaml` is: a small invented house, not nr 46. No secret goes in
either.

## ModernAppTemplate is not touched

ModernAppTemplate is never edited from here. A template-owned file that 3DHouse needs to be different
is changed in 3DHouse, and no close-out entry or card request asks the operator to carry the
change back to the template.

## No tombstones

Delete replaced code completely: no "moved to X" comments, forwarding stubs, deprecated aliases,
commented-out blocks or helpers kept in case they come back. The model follows the same rule: an
element the house no longer has is deleted from `house.yaml`, not commented out. The same holds for
prose: when a convention changes, rewrite the doc rather than appending a note that the old rule no
longer holds.

## Validate at the boundary, nowhere else

No `try`/`catch` that swallows an error, no silent fallback, no retry or cache without an observed
failure to point at, and no guard for a condition the types already rule out.

The boundary is the house file. `parseHouse` checks it, throws `HouseParseError` for a file it cannot
use and reports every other problem as a warning. What it accepted is not checked again further in,
and a case the generator cannot build is a warning too, never a silent skip: `pnpm viewer:check` fails
on any warning.

## Code style

No formatter is configured. Match the code around a change (single quotes, lines as long as the code
beside them), and never reformat code the change does not otherwise touch. The lint is the
frontend's `pnpm check` (ESLint, the type check and knip) and the backend's Ruff, mypy and vulture.
TypeScript runs strict with unused locals and parameters as errors. The viewer is type-checked as a
project of its own, `frontend/tsconfig.viewer.json`, which allows its constructor parameter
properties; the site's own code keeps the template's `erasableSyntaxOnly`.

## Testability is critical

Every change to the code ships with a test. A feature without one is incomplete, and "verified by
hand" is no substitute: the point of a test is that it runs again next time. What that means here:

- **Input.** A change to what the viewer does in response to the mouse, the keyboard or touch ships
  with a test in `frontend/viewer/scripts/interactions.ts`, which drives the dev page with real
  input events and uses the test hook only to set a scene up. What a page asks of the viewer's
  public API that no input drives (a note's anchor resolved or lost, a flight to a saved view) is
  tested there too, through the test hook.
- **What is drawn.** A change to what the viewer draws shows in a named view of
  `frontend/viewer/scripts/screenshots.ts`'s default set; a feature with a look of its own and no
  view to show it adds one.
- **The format and the generator.** `pnpm viewer:check` parses and generates the house and fails on
  any warning, so a new rule the parser or the generator enforces is a warning it can raise.
- **The model.** A change to `house.yaml` is data, not code, and ships no test of its own: it is
  proven by `pnpm viewer:check` staying green and a render of what changed, looked at.
- **The site.** A change to the site's own code ships with a test in its suites: a Playwright spec
  under `frontend/tests/`, which drives the site's pages in a browser, or a pytest test under
  `backend/tests/`.
- **Tests follow the model.** A test reads the values it checks from `model/house.yaml` as written
  and picks its subjects by rule (the living room, the window with the most panels), never by a
  hard-coded id or dimension, so a correction to the model never breaks a test.

The viewer's suites are hermetic: each starts its own Vite server and a headless Chromium on
SwiftShader in the `modern-app` sidecar, needs no GPU, no backend and nothing outside the
environment. The site's suites use the environment's Postgres and S3, and the Playwright suite
starts a backend of its own per worker. How a slice is proven as a whole is
[`slice-test-plan.md`](slice-test-plan.md).
