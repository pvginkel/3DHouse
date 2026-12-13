# 3DHouse

A 3D model of the operator's house, nr 46, and the viewer that walks through it. The house is data:
`model/house.yaml`, traced from the 1974 drawings, from which the viewer generates every mesh. There
are two phases: the viewer, built in chat, and the site around it, where notes and photos are pinned
to places in the house and shared through expiring links, built as slices through the dev pipeline.

## Repo structure

- `viewer/` — the viewer, plain TypeScript and three.js built with Vite, and the one component of
  `kc project list`: `src/index.ts` is its public API, `src/page/` the thin page around it,
  `scripts/` its suites (`check`, `screenshots`, `test:interactions`).
- `model/` — `house.yaml`, the house, and `underlays/`, the drawings the viewer can lay under it.
- `docs/` — the spec, the house format and the workflow docs below.
- `assets/` — the scanned drawings the model is traced from.

The slices live in the spec repo, `../3DHouseSpecs`: a separate git repo, and a working tree that
several sessions share. Commit there early, stage files by name, and never `git add -A`.

## Running the viewer's tools

They run in the `modern-app` sidecar. From the repo root, `kc project setup|build|lint|test` run
the curated gates; anything else goes through `kc cexec modern-app …` from `viewer/`, for example
`kc cexec modern-app pnpm screenshots --only overview` or `kc cexec modern-app pnpm test:interactions`.
`pnpm dev` serves the live viewer on the environment's `viewer` port.

## The deploy repo

`../3DHouseDeploy` is the site's chart and Terraform, and Argo CD applies whatever reaches its
`main`. So a commit reaches that `main` only at a SHA the operator's plan Job has read, CI's image
pins alone exempt, and only a phase whose `Target:` is that repo commits there. A change the doc
phase or the wrap-up finds it needs goes to the close-out report, for the operator to plan and land.
[`docs/slice-test-plan.md`](docs/slice-test-plan.md) § 4.1 has how a commit is planned and lands.

## Docs

- [`docs/plan.md`](docs/plan.md) — the spec: the phases, the viewer's design, the Decisions.
- [`docs/house-format.md`](docs/house-format.md) — the format of `model/house.yaml`.
- [`docs/change-discipline.md`](docs/change-discipline.md) — the rules every change obeys; read it
  before changing the code or the model.
- [`docs/slice-test-plan.md`](docs/slice-test-plan.md) — how a slice is proven.
- [`docs/slice-doc-plan.md`](docs/slice-doc-plan.md) — which docs a slice brings up to date.
