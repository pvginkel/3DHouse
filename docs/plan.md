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
- **stairs**: simple stepped shapes;
- **rooms**: name, outline, level and ceiling height. Rooms drive stepping into a room, the room
  labels, the split between solid and ghost (see Viewer), and the floor-plan inset.

A generator turns this file into three.js geometry. A change such as "the 6-panel kitchen window is
now 3 panels, and there's an extra room to the right of it" becomes an edit of a few lines, and
every change is a git diff. There is no Blender or other modelling step.

The file stays in git and is changed through Claude. The site gets no model editor.

## Phase 1 — the viewer, built in chat

1. **Environment.** Add the `modern-app` tool container, which phase 2 needs as well, so only one
   restart is needed. Expose a port for the dev server so the operator can open the viewer.
2. **Trace the drawings into `house.yaml`.** Start with the ground floor (1:20, complete dimension
   chains). Then the first floor, then the attic floor and roof terrace. The roofs come from
   section AA and the four elevations. Each floor-plan drawing is also available as a switchable,
   to-scale underlay on its level, so it is easy to check that the walls line up.
3. **Viewer.** Build the viewer described under Viewer below. Start with a quick version of the
   ghost view on a rough ground floor, because how it looks decides everything after it. The
   operator judges it in the browser before the rest is built.
4. **Review loop.** Claude renders screenshots headlessly from fixed viewpoints (each elevation, and
   each level from above) to compare against the drawings. The operator also looks around in the
   live viewer. The operator describes the as-built changes and measurements in plain language, and
   Claude edits `house.yaml`. Millimetre accuracy is not the goal.

**Level of detail:** walls, floors, ceilings, windows and doors with their panel divisions, stairs,
and roofs. No furniture and no installations.

**Done when** the operator recognises the house.

The phase 1 viewer is plain TypeScript and three.js with a thin page around it, so phase 2 can
take it over unchanged.

### Where phase 1 stopped (2026-12-13)

The whole house as drawn is in `model/house.yaml`, and the as-built pass has started: the gable
windows and the panes beside them are corrected, and the walls and floor no longer fight with or
stick out of the roofs. The operator moved to phase 2 with many small corrections still to make,
to be made through notes (see "Model corrections through notes" below).

Still open, not yet answered by the operator:

- **North.** The drawing's up is not north. If nr 46 is the house nearest the Oranjestraat on the
  site plan, up is south, otherwise east.
- **Inside a room**, the levels above stay visible as ghost; `roomHidesAbove: true` gives a strict
  cut instead.
- **`slaapkamer3-verhuisramen`** is 215 tall; the drawing has its top level with the sloped pane
  beside it (≈ 224).
- Guesses marked `GUESS` in `house.yaml` (sills, heights, ceilings, the zitkuil step).
- Render nits: faint dotted lines where the walls meet the flat roof at +834, and window and door
  frames that lie flush with their wall faces.

Tools: `pnpm viewer:screenshots` (with `--only`, `--camera x,y,z --target x,y,z`),
`pnpm viewer:check`, `pnpm viewer:interactions` in `frontend/`, all run in the `modern-app` sidecar.

## Viewer

The viewer has to be technical but usable. Its purpose is to talk with a repair person about an
issue or a change. Users are not expected to be good at 3D navigation, so there is one navigation
model, and it does most of the work itself. Everything in this section is a viewer setting in code
and can be changed later.

### Seeing the rest of the house: the ghost view

- The room the camera is in is drawn solid.
- Everything else is drawn as a ghost: faint surfaces plus thin black edge lines.
  - Every ghost surface uses the same colour and the same low opacity. Overlapping ghost surfaces
    therefore get darker with each wall between the camera and what lies behind it, and the result
    does not depend on drawing order. That avoids the sorting flicker of ordinary transparency.
  - The edge lines keep the structure readable where the surfaces have faded, and they give the
    model the look of the architect's drawings.
  - A slider sets the ghost strength, from almost solid to edges only.
  - Doors and windows have their own colour, so they remain visible through walls.
- Example: standing in the hall and looking up, the bathroom above shows through the ceiling.

### Navigation

- **Rotate, pan and zoom.**
  - Drag rotates around the focus point.
  - Right-drag, or a two-finger drag on touch, pans.
  - Scroll, or pinch on touch, zooms towards the point under the cursor.
- **Walls fall away.** Walls between the camera and the focus point automatically switch to ghost.
  Panning or zooming into a room therefore removes the walls in front of the camera. This works
  from outside the house as well, dollhouse-style.
- **Step into a room.** Double-click or double-tap a room, or pick its name from a list. The camera
  flies to the room at eye height. Inside, drag looks around. Click or tap a spot on the floor to
  walk there, Street View-style, or use the arrow keys or WASD.
- **Home.** A button returns to the overview of the whole house.
- **Cut-away by level.** Show the house up to a chosen level and hide the roofs and the floors
  above it.
- **Floor-plan inset.** A small floor plan in a corner shows the camera position and view
  direction, so both sides of a phone call can see "I'm in the hall, looking at the toilet wall".

### Measuring

- **Hover dimensions.** Hovering over an element highlights it and draws its dimension lines on it
  without any click:
  - a wall shows its length and height;
  - a window or door shows its width, height and sill height, and its number of panels;
  - a room shows its width, depth and ceiling height.

  Touch screens have no hover, so a tap does the same.
- **Ruler.** Click two points to get a distance line in centimetres. The points snap to corners,
  edges and surfaces.
- Dimensions are as accurate as the drawings plus the operator's corrections, so they are shown as
  approximate (≈).
- In phase 2, a ruler measurement can be saved into a layer like a note, so a share link can carry
  "this wall is ≈ 291 cm".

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
- **Note**: layer, title, text, position (a plane of the model plus x/y on that plane), and an
  optional saved camera view. A note holds several photos, in order.
- **Photo**: note, storage key, dimensions, thumbnail.
- **ShareLink**: name, token hash, expiry date (the link's last day: it opens until midnight that
  night, Amsterdam time), and the set of layers it covers.

Notes and pictures are one entity: a picture is a note with photos attached. A note is anchored to
a plane of the model, one face of an element of `house.yaml` (a wall, a door or window, a floor or
ceiling, a roof), at x/y on that face: a note is always about something in the house, never about a
point in space. It moves with its plane, so a correction to `house.yaml` that moves a wall carries
the wall's notes along. A correction can also take an anchor away: the element is gone, or the spot
is no longer on its face, past the end of a shortened wall or inside a door added to it. The note
then shows an alert that its anchor went away, so that it can be placed again or deleted.

### Owner features

- **Layers.** Create, rename, delete, and show or hide layers.
- **Placing notes.**
  1. Click or tap a surface. The note is pinned to the face under it, at that spot, and the viewer
     places it: a tag in its layer's colour that stands a little off the wall or ceiling, always
     faces the camera and stays the same size on screen.
  2. Optionally save "the spot the photo was taken from". The viewer then flies the camera to that
     viewpoint when the note is opened. For a leak, this is likely the most useful part.
- **Notes panel.** The notes of the layers shown, with their text and photos, are listed in a panel
  to the right of the model; nothing pops up over it. On a phone the panel is a drawer at the
  bottom of the page. The panel has two tabs at its bottom: Notes, for the notes, and Links, for
  the share links. Clicking a tag in the model goes to its note in the panel, and clicking a note
  in the panel goes to it in the model. A note's photos show one at a time, with next and
  previous, and a click on one opens it in a viewer over the page, nearly the size of the window and
  covering the screen on a phone, with pinch to zoom and drag to pan.
- **Photo upload.** Upload straight from a phone. The server applies the rotation from the photo's
  EXIF data and makes resized copies.
- **Share links.**
  - Make a link of the layers shown at that moment, with a name and an expiry date, then copy it.
  - A list of existing links, each of which can be edited (its name, expiry date and layers) or
    deleted.

### Public access

- `/s/<token>` opens a read-only viewer that shows only the layers the link covers.
- Tokens are random, at least 128 bits, and stored hashed. KerstDiner stores its tokens in plain
  text, which is acceptable for party guests but not for links that go to strangers.
- Expiry is checked on the server. An expired or deleted link returns "not found".
- Photos are served only through the token, never from a public bucket URL.

### Model corrections through notes

The operator's remaining as-built corrections go in as notes on the live site: pinned at the spot,
in plain language, with measurements and photos where useful ("this 6-panel window is 3 panels",
"this wall is 291 from the corner"). A Claude session in this repo's environment reads those notes
from the production database, read-only, and edits `house.yaml` as in phase 1. This needs
**read-only access to the production database** for this environment, and nothing more: a read-only
Postgres role and its password as a KubeCoder catalog secret, the way IoTSupport and Pilot do it
(`iotsupport-prd-db-readonly-password`, `pilot-prd-db-readonly-password`), and whatever lets the
environment reach the database.

The session gets no read access to the photos, and nothing tells correction notes apart or marks
one done: the operator deletes a note once a session has processed it. The operator, 2026-12-17:
"Right now I only need Claude to be able to access the database read only. I don't need photo
access, and I don't need an ability to do something with notes. I can delete them myself when the
agent has processed them."

### Delivery

Phase 2 runs as slices through the dev pipeline, in about this order:

1. Set up the template, move the viewer in, and deploy.
2. Layers, notes and photos.
3. Read-only access to the production database for this environment, and nothing more.
4. Share links.

## Decisions

1. **House model editing.** The model stays in git and is changed through Claude. The site has no
   model editor.
2. **Recipient permissions.** Share-link recipients get read-only access. Recipients will not add
   photos or comments.
3. **Scope.** Only the operator's house, nr 46, is modelled. The other two houses in the drawing
   set are left out completely.
4. **Orientation.** Nr 46 is built as drawn, not mirrored. Nr 48 is the mirror image and nr 50 is
   built as drawn, but neither is modelled.
