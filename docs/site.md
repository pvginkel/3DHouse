# The site

The site around the viewer, as it is built: a ModernAppTemplate app whose home page is the house,
behind the owner's login, and whose share links open it read-only to others, deployed at
`https://3dhouse.ginbov.nl`.

## Its parts

3DHouse is generated from ModernAppTemplate, its answers in the three `.copier-answers.yml`: a Flask
backend (`backend/`) on Postgres, with S3 storage and OIDC login, and a React frontend (`frontend/`)
with an API client generated from the backend's OpenAPI schema. The viewer lives inside the
frontend, in `frontend/viewer/`, and the house stays at the repository's root, in `model/`. The
backend keeps the owner's layers, notes and photos ([`notes.md`](notes.md)) and share links
([`share-links.md`](share-links.md)).

## The house on the site

The home page, `/`, is the house and the notes panel beside it, under a header with the signed-in
user's menu. `HouseView` (`frontend/src/components/house/house-view.tsx`) mounts the viewer, its
toolbar and its plan inset, and hands the viewer to the notes panel ([`notes.md`](notes.md)). A
share link's page, `/s/<token>`, mounts the same `HouseView` beside a read-only panel of the link's
layers, under a header with no menu ([`share-links.md`](share-links.md)). The house comes from
`frontend/src/lib/house.ts`, which imports `model/house.yaml` and the drawings under
`model/underlays/` into the frontend's build. So the site shows the house of the commit it was built
from, and a change to `house.yaml` reaches it with the next deploy; the backend serves no part of
the house. A warning the parser or the generator raises shows in the toolbar's banner.

Because the build reads `../model`, the frontend's image builds from the repository's root
(`frontend/Dockerfile`), and the root `.dockerignore` keeps all but `frontend/` and `model/` out of
its context. The backend's image builds from `backend/`.

In test mode `HouseView` reports through the template's test events: the `ui_state` `house.viewer`
is ready once the viewer has drawn the house, and `house.view` each time the view settles after a
move, carrying the room, the level, the ruler and the camera, so that a spec acts on a still house.
The notes panel's own events are [`notes.md`](notes.md) § In test mode, and the share page's
[`share-links.md`](share-links.md) § In test mode.

## The dev page

The frontend's dev server (`pnpm dev`, port 5173) also serves the viewer's dev page,
`frontend/viewer/index.html`, at `/viewer/`: the viewer on `model/house.yaml`, with no login, which
reloads the house when the file changes, and the page the viewer's suites drive. The production
build has no such page: there, `/viewer/` answers with the site's own page.

## The owner's login

Every page but a share link's is the owner's. The frontend shows none until the backend says who
is signed in (`/api/auth/self`). A visitor who is not signed in gets a 401, on which the generated
API client sends the browser to the backend's `/api/auth/login`, and from there to Keycloak, realm
`homelab`, client `3dhouse`. The backend knows one role, the client role `admin`
(`backend/app/services/container.py`): a signed-in user without it is refused with a 403 and sees
the No Access screen. With OIDC off, as the environment's dev stack runs it, every request is the
local admin, who holds `admin`.

A share link's page, `/s/<token>`, is a public route: its definition carries
`staticData: { public: true }`. The auth gate renders a public route at once, whatever the auth
check answers, and the API client's redirect skips it (`isPublicRoute` in
`frontend/src/lib/auth-redirect.ts`), so a 401 there sends no one to the login. The backend's
endpoints under a share link's token are `@public` and `@no_role_check`: they answer a visitor not
signed in and a user without `admin` as they answer the owner ([`share-links.md`](share-links.md)
§ The API).

## Deployment

One stage, prd, public at `https://3dhouse.ginbov.nl`. A push of `main` runs the Jenkins job
`3DHouse` (the `Jenkinsfile`): the backend's and the frontend's suites, the images `3dhouse`, the
backend, and `3dhouse-ui`, nginx serving the frontend's build and proxying `/api/` to the backend in
the same pod, then a commit pinning both into the deploy repository, `pvginkel/3DHouseDeploy`. Argo
CD's Application `3dhouse-prd` syncs that commit on its own: its PreSync hook applies the deploy
repository's Terraform, which holds the database, the photo bucket and the Keycloak client with its
role, then the chart rolls the pod, whose init container migrates the database before the backend
starts. The frontend's build opens with `pnpm viewer:check` on `model/house.yaml`, so a house the
check warns on fails the frontend's suite and its image; the viewer's other suites are not in the
build: they run in this environment's gates.

How a commit lands on the deploy repository is [`CLAUDE.md`](../CLAUDE.md) § The deploy repo; how a
push is followed and the deployed site checked is [`slice-test-plan.md`](slice-test-plan.md) § 4 and
§ 5.
