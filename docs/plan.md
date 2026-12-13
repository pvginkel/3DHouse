# 3DHouse — plan

A website for walking through the house in 3D. Notes and photos are pinned to specific places in
the house and grouped into layers, and selected layers can be shared through expiring links. The
first use is the leak: send the people involved photos that are attached to the spot in the house
where they were taken.

There are two phases. **Phase 1** builds the viewer from the architectural drawings and corrects it
for the changes made to the house since. That work happens in chat. **Phase 2** turns the viewer
into a proper site with layers, notes, photos and share links.

## Source drawings

The drawings are in `assets/`, scanned from the 1974 drawing set (architect Willem ter Voort, job
number 73-1, "3 woningen te Beusichem"). All dimensions are in centimetres.

| File | Content | Scale |
|---|---|---|
| `Verkooptekening.png` | Sales sheet: four elevations, three floor plans, site plan | 1:100, 1:500 |
| `Begane grond.png` | Ground floor, with complete dimension chains | 1:20 |
| `Verdieping.png` | First floor | 1:20 |
| `Dakterras.png` | Attic floor and roof terrace | 1:20 |
| `Doorsnede AA.png` | Section AA, with every level height | 1:20 |
| `Gevel entreezijde.png`, `Gevel woonzijde.png`, `Gevel eten.png`, `Gevel keukenzijde.png` | The four elevations | 1:20 |

Section AA gives the levels: peil (ground-floor reference) = 0. The sunken living area
(`wonen-zitkuil`) is −40. The first floor is +265/+280 and the work platform (`werkplateau`) is
+280. The roof terrace is +540. The roof edges are at +651 and +834.

## Core decision: the house is data, not a mesh

The house is described in a single declarative file, `house.yaml`, in centimetres. It uses the same
numbers as the drawings and contains:

- **levels**: name and floor height;
- **walls**: outline and thickness, per level;
- **openings**: host wall, offset along that wall, width, height, sill height, number of panels,
  and type (window, door, sliding door);
- **slabs**: floors, ceilings and the roof terrace;
- **roofs**: planes defined by eave, ridge and slope;
- **stairs**: simple stepped shapes.

A generator turns this file into three.js geometry. A change such as "the 6-panel kitchen window is
now 3 panels, and there's an extra room to the right of it" becomes an edit of a few lines, and
every change is a git diff. There is no Blender or other modelling step.

The file stays in git and is changed through Claude. The site gets no model editor (see open
question 1).

## Phase 1 — the viewer, built in chat

1. **Environment.** Add the `modern-app` tool container, which phase 2 needs as well, so only one
   restart is needed. Expose a port for the dev server so the operator can open the viewer.
2. **Trace the drawings into `house.yaml`.** Start with the ground floor (1:20, complete dimension
   chains). Then the first floor, then the attic floor and roof terrace. The roofs come from
   section AA and the four elevations. Each floor-plan drawing is also available as a switchable,
   to-scale underlay on its level, so it is easy to check that the walls line up.
3. **Navigation.**
   - Orbit and a walk mode.
   - Cut-away by level: hide the roofs and the floors above, dollhouse-style. This is needed to
     show where a leak runs.
   - Touch controls, because share-link recipients will open the viewer on their phones.
4. **Review loop.** Claude renders screenshots headlessly from fixed viewpoints (each elevation, and
   each level from above) to compare against the drawings. The operator also looks around in the
   live viewer. The operator describes the as-built changes and measurements in plain language, and
   Claude edits `house.yaml`. Millimetre accuracy is not the goal.

**Level of detail:** walls, floors, ceilings, windows and doors with their panel divisions, stairs,
and roofs. No furniture and no installations.

**Done when** the operator recognises the house.

The phase 1 viewer is plain TypeScript and three.js with a thin page around it, so phase 2 can
take it over unchanged.

## Phase 2 — the site

It uses the same setup as `pvginkel/KerstDiner`:

- ModernAppTemplate (Flask, Postgres, React, Vite);
- OIDC login for the owner;
- a deploy repo synced by Argo CD;
- a public ingress, because share links go to outsiders.

The one difference is `use_s3: true`, for photo storage. KerstDiner keeps its photos as static
files in the repo.

### Data model

- **Layer**: name, colour, sort order.
- **Note**: layer, title, text, position, orientation (quaternion), size, display mode (pin or
  photo plane), and an optional saved camera view.
- **Photo**: note, storage key, dimensions, thumbnail.
- **ShareLink**: label, token hash, `expires_at`, `revoked_at`, and the set of layers it covers.

Notes and pictures are one entity: a picture is a note with a photo attached. Notes are anchored in
world coordinates, so a later change to `house.yaml` does not move them. That means the site can go
live on a model that is good enough, and the model can keep improving after launch.

### Owner features

- **Layers.** Create, rename, delete, and show or hide layers.
- **Placing notes.**
  1. Click a surface. A raycast returns the point and the surface normal, and the note lands flush
     against the wall or ceiling.
  2. A photo note shows as a plane. Rotate and resize it with a transform handle.
  3. Optionally save "the spot the photo was taken from". The viewer then flies the camera to that
     viewpoint when the note is opened. For a leak, this is likely the most useful part.
- **Photo upload.** Upload straight from a phone. The server applies the rotation from the photo's
  EXIF data and makes resized copies.
- **Share links.**
  - Pick layers, set an expiry, add a label, then copy the link.
  - A list of existing links, each of which can be revoked.

### Public access

- `/s/<token>` opens a read-only viewer that shows only the layers the link covers.
- Tokens are random, at least 128 bits, and stored hashed. KerstDiner stores its tokens in plain
  text, which is acceptable for party guests but not for links that go to strangers.
- Expiry and revocation are checked on the server. An expired or revoked link returns "not found".
- Photos are served only through the token, never from a public bucket URL.

### Delivery

Phase 2 runs as three slices through the dev pipeline:

1. Set up the template, move the viewer in, and deploy.
2. Layers, notes and photos.
3. Share links.

## Open questions

Each question lists the recommendation first.

1. **House model editing.** Keep the model in git and change it through Claude, with no model
   editor in the site. A model editor would be a large project of its own.
2. **Recipient permissions.** Share-link recipients get read-only access for now. Letting a plumber
   add photos or comments would be a later addition.
3. **Neighbouring houses.** Model only this house, with the adjoining walls of the other two houses
   drawn as plain blocks.
