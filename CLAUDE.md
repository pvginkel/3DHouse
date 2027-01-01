# 3DHouse

A 3D model of the operator's house, nr 46, and the viewer that walks through it. The house is data:
`model/house.yaml`, traced from the 1974 drawings, from which the viewer generates every mesh. There
are two phases: the viewer, built in chat, and the site around it, where notes and photos are pinned
to places in the house and shared through expiring links, built as slices through the dev pipeline.

## Repo structure

A ModernAppTemplate monorepo; the first three entries are the components of `kc project list`.

- `frontend/` — the site's React frontend, whose home page is the house; and `frontend/viewer/`,
  the viewer, plain TypeScript and three.js: `src/index.ts` is its public API, `src/page/` its dev
  page, `scripts/` its suites (`viewer:check`, `viewer:screenshots`, `viewer:interactions`).
- `backend/` — the site's Flask backend, on Postgres and S3.
- the root (`root`) — the suite runner CI calls (`tools/`), the dev stack (`scripts/dev.py`) and
  the `Jenkinsfile`.
- `model/` — `house.yaml`, the house, and `underlays/`, the drawings the viewer can lay under it.
- `docs/` — the spec, the house format, the site and the workflow docs below.
- `assets/` — the scanned drawings the model is traced from.

The slices live in the spec repo, `../3DHouseSpecs`: a separate git repo, and a working tree that
several sessions share. Commit there early, stage files by name, and never `git add -A`.

## Running the tools

They run in the `modern-app` sidecar. From the repo root, `kc project setup|build|lint|test` run
the curated gates; anything else goes through `kc cexec modern-app …` from `frontend/`, for example
`kc cexec modern-app pnpm viewer:screenshots --only overview` or
`kc cexec modern-app pnpm viewer:interactions --only ruler`. `pnpm dev` in `frontend/` serves the
live viewer at `/viewer/` on the environment's `viewer` port.

**The frontend has no formatter, and Prettier is never run there.** `pnpm check` (ESLint, tsc and
knip), run through `kc project lint`, judges its style, and code is formatted by hand in the style
of the code beside it. `prettier --write` rewrites whole files to Prettier's defaults (double
quotes, 80 columns), and `prettier --check` fails files no change touched.

## The deploy repo

`../3DHouseDeploy` is the site's chart and Terraform, and Argo CD applies whatever reaches its
`main`. So a commit that changes anything under `terraform/`, or a `config/<stage>/*.tfvars`,
reaches that `main` only at a SHA the operator's plan Job has read. Any other commit, CI's image
pins among them, needs no plan Job. Only a phase whose `Target:` is that repo commits there, and the
doc phase to its `README.md`. Any other change the doc phase or the wrap-up finds it needs goes to
the close-out report, for the operator to land.
[`docs/slice-test-plan.md`](docs/slice-test-plan.md) § 4.1 has how a commit lands.

## Production's notes

Production's notes are read through the read-only connection `.kubecoder/config.yaml` gives,
`THREEDHOUSE_PRD_DB_HOST`, `_NAME`, `_USER` and `_PASSWORD` (`psql` in this container), to make the
model corrections they carry. Nothing on production is written: the operator deletes a note once a
session has processed it.

## Docs

- [`docs/plan.md`](docs/plan.md) — the spec: the phases, the viewer's design, the Decisions.
- [`docs/house-format.md`](docs/house-format.md) — the format of `model/house.yaml`.
- [`docs/site.md`](docs/site.md) — the site as built: the house on it, the login, the deployment.
- [`docs/notes.md`](docs/notes.md) — the owner's layers, notes and photos as built: anchors, the
  panel, the API.
- [`docs/share-links.md`](docs/share-links.md) — the share links as built: the Links tab, the share
  page, the token's API.
- [`docs/change-discipline.md`](docs/change-discipline.md) — the rules every change obeys; read it
  before changing the code or the model.
- [`docs/slice-test-plan.md`](docs/slice-test-plan.md) — how a slice is proven.
- [`docs/slice-doc-plan.md`](docs/slice-doc-plan.md) — which docs a slice brings up to date.
