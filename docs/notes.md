# Layers, notes and photos

The owner's notes on the site, as they are built: remarks pinned to a face of the house, grouped
into layers, with photos and saved ruler measurements, listed in the notes panel beside the house.
The backend keeps them; the viewer places, draws and flies to them through its public API; the
panel on the home page (`frontend/src/components/notes/`) joins the two. The home page is the
owner's, behind the login ([`site.md`](site.md)); a share link opens some of the layers, read-only,
to whoever holds its address ([`share-links.md`](share-links.md)).

## A note's anchor

A note is pinned to one face of one element of `model/house.yaml`, never to a point in space: the
element's `id`, which side of it, and x/y on that face in the face's own frame, in centimetres. The
rule is `frontend/viewer/src/viewer/anchors.ts`.

| Element | Sides | x and y |
|---|---|---|
| wall | `left`, `right` of from→to | x along from→to from `from`, y up from the wall's foot |
| opening in a wall | `left`, `right`, as its wall | x along the wall from the opening's near side, y up from its bottom |
| slab | `top`, `underside` | plan x and y |
| roof | `top`, `underside` | x along the eave, y up the slope, from the outline's first point |
| opening in a roof | `top`, `underside`, as its roof | the same, from the opening's low corner |

So a note moves with its element and its frame: a wall moved carries its notes along, and a wall
lengthened at its `from` end moves them along it by as much. Nothing else takes a note: a stair,
the floor the viewer generates for each room of a house with no slabs, a wall's ends and top, a
slab's or a roof's edge, the face a level cut-away leaves.

An anchor is lost when the house has no such element or face, or when the spot is no longer on the
face as drawn: past the end of a shortened wall, outside an outline, inside an opening or a hole,
on a corner the neighbouring wall owns. The backend stores an anchor as it was placed and never
checks it against the house, which reaches the browser in the frontend's build: the viewer resolves
every anchor on the house it was built with, so a deploy with a corrected `house.yaml` is what moves
a note or loses it.

## The viewer's part

The viewer knows no backend; the page hands it the notes and reads back what the owner does, all
through `frontend/viewer/src/index.ts`:

- **Placing.** `setPlacing(true)` turns placing mode on: a click or a tap gives the `place` event
  instead of walking, measuring or showing dimensions, and the toolbar's hint names the mode. The
  event carries the anchor of the face under it and the point, or no anchor, a reason (`nothing`,
  `stair`, `floor`, `edge`) and a sentence to show. A tap takes the first solid surface under it,
  else the first ghost. Esc, and turning the ruler on, end placing mode.
- **Tags.** `setNotes` draws each note as a tag in its layer's colour: it stands a little off its
  face, always faces the camera and keeps its size on screen. A solid surface in front hides it, a
  ghost does not, and it hides with what it is on (a level the cut-away hides, the part above the
  cut). `setOpenNote` marks the opened note's tag, larger and ringed. A click or a tap on a tag
  gives `noteclick` with the note's id. `lostNotes()` and the `noteslost` event give the ids whose
  anchor the current house does not resolve; those draw nothing.
- **Views.** `currentView()` is the camera as a view to save: eye and target in plan cm, standing
  in a room or not. `flyToView` flies back to one, in perspective with no level cut away, and a
  standing view into the room it stands in. `flyToAnchor` flies to a view of the spot from in front
  of its face. `anchorPoint` is where an anchor is on the house as it now is.
- **Measurements.** `measurement()` and the `measure` event give the ruler's measurement once both
  ends are picked, each end pinned as a note is, or not, and why. A ruler end on a surface is pinned
  by the face rule a tap uses; one snapped to a corner or an edge, to a face the point lies on, one
  facing the camera before one facing away and the snapped line's own element before any other. A
  saved measurement, a tag given a `farEnd`, is drawn as the ruler draws one, in its layer's
  colour: a line between its ends, a dot on each and its length on the house as it now is, whose
  label is its tag. `flyToMeasurement` frames both ends.

A layer hidden on the page is the page's matter: its notes are left out of `setNotes`.

## The notes panel

The home page shares the page between the house and the notes panel: the panel stands to the right
of the house on a wide screen, and is a drawer at the bottom of the page on a phone. The open drawer
takes half the page and the house shrinks to the rest, so a note flown to stays in sight.

**Tabs.** The panel's last row is the bar of its two tabs: Notes, the layers and the notes below,
and Links, the share links ([`share-links.md`](share-links.md)). On a phone the tab bar shows only
in the open drawer; the closed drawer's heading names the open tab, and the drawer opens with "Show
the notes" or "Show the links". The placing and measuring rows stay above either tab, and whatever
opens a note or its form opens the Notes tab: a tag clicked, a note placed, a measurement saved or
measured again.

**Layers.** A layer is made with a name and a colour, offered the first colour of a small palette
that no layer has yet, and goes last. It is renamed and recoloured, shown or hidden, and deleted
after a confirmation that says how many notes and photos go with it; a deleted layer drops out of
the share links that covered it. Which layers are shown is the page's state, not stored: every layer
is shown when the page loads, saving a note into a hidden layer shows it, and a new share link
covers the layers shown. The panel lists the notes of the layers shown, in the order they were
placed.

**Placing a note.** "Place a note" (once there is a layer) turns placing mode on, and on a phone
closes the drawer to leave the house to tap on. A tap that places nothing shows the viewer's reason
in the panel's header; Cancel, Esc or the ruler end it. A placed spot opens the new note's form:
its layer (the first layer shown), title and text, and whether to save the current view with it.
Until it is saved, the new note's tag is drawn in its layer's colour, as the opened one.

**A note.** Its header (its layer's colour, title and layer) opens and closes it; opening it flies
the house to its saved view, or with none to its spot. Opened, it shows its text and photos, saves,
replaces or clears its view, and is edited (layer, title, text), placed again or deleted after a
confirmation that counts its photos. A click on a tag opens its note in the panel and brings it into
view, without moving the house. A note whose anchor went away shows an alert that says so, with
"Place again" and "Delete"; placed again, the note keeps everything but its anchor.

**A saved measurement.** While the ruler shows a measurement and no note is being placed, drafted or
measured again, a bar under the panel's header shows "The ruler shows ≈ N cm" with "Save
measurement". Saving turns the ruler off and opens the new note's form for it, headed with its
length; an end that pins to nothing is refused, the bar saying which end and why. Its card shows its
length on the house as it now is, ≈ in whole centimetres, and opening it with no saved view frames
both ends. It is lost when either end is, and "Measure again" stands where "Place again" does: the
ruler starts afresh, and once both new ends pin they replace the old ones together.

**Photos.** A closed note shows the thumbnails of its first five photos and a tile counting the
rest. An opened note shows one photo at a time, in upload order, with previous and next, and deletes
the one shown after a confirmation. A click on a photo, a thumbnail included, opens the photo viewer
at it, and the tile opens it at the first photo it counts. "Add photos" takes several
at once, from a phone's camera or its library, and sends them one after another, a request each,
so the note's order is the order chosen and photos together larger than a request may carry all
arrive. A photo the server refuses is reported and the rest still go.

**The photo viewer** (`photo-viewer.tsx`) shows the note's photos large, in a dialog over the page:
95 % of the window, and all of it on a phone, upright or on its side (a window under 48 rem wide or
32 rem high). Two fingers zoom the photo and move it with them; the wheel, a trackpad's pinch, a
double click or tap and the zoom buttons zoom it too, up to eight times, and a drag pans a zoomed
one, no further than its edges. A swipe, the arrow keys and the buttons at the sides step to the
photo beside it, which starts whole. The close button, Esc, a press beside the viewer and a pull down
on a whole photo close it, and the note is left at the photo it was closed at; a closed note stays
closed. The keys pressed in it do not reach the house behind it. It shows the server's view copy, so
a zoom shows no more detail than its 2048 pixels hold. The gestures are `use-photo-gestures.ts`.

## Photos on the server

A photo is one request, `POST /api/notes/<id>/photos` with the file in the form field `file`: a
JPEG, a PNG or a HEIC, at most 50 MB (the backend's `MAX_UPLOAD_SIZE_MB`). Anything else is refused,
409 for a file that is no readable JPEG, PNG or HEIC and 413 for one too large. The bucket keeps the
file as uploaded, at `photos/<32 hex digits>` with its content type, and two copies beside it: a
view copy at most 2048 pixels on its longest side and a thumbnail at most 320, never enlarged. The
copies are JPEGs, turned upright by the orientation the file records, and carry none of its metadata
but its colour profile, so a phone's GPS position stays in the original alone. A photo's `width` and
`height` are its size upright.

The copies are served behind the owner's login, from `/api/photos/<id>/view` and
`/api/photos/<id>/thumbnail` (`backend/app/api/photos.py`), never from the bucket or the template's
`/api/cas/`, which the login does not guard. They never change, so they are cached as immutable. A
share link's holder gets them under the link's token instead, each request checked against the
link's expiry date ([`share-links.md`](share-links.md) § The API). Deleting a photo, a note or a
layer deletes the photos' files from the bucket once the delete has committed; a note's other photos
keep their order.

## The API

Every endpoint here is under the API blueprint, behind the owner's login: 401 for a visitor not
signed in, 403 for a user without the `admin` role. A share link's endpoints are
[`share-links.md`](share-links.md) § The API.

| Endpoint | Does |
|---|---|
| `GET /api/layers` | every layer in its order, each with `note_count` and `photo_count` |
| `POST /api/layers`, `PUT /api/layers/<id>` | make a layer (placed last), rename and recolour it: `{name, colour}` |
| `DELETE /api/layers/<id>` | delete a layer with its notes and their photos, and drop it from the share links |
| `GET /api/notes` | every note in the order placed, with its anchor, view, measurement and photos |
| `POST /api/notes`, `PUT /api/notes/<id>` | place a note, replace it whole |
| `DELETE /api/notes/<id>` | delete a note with its measurement and photos |
| `POST /api/notes/<id>/photos` | add a photo, last in the note's order |
| `GET /api/photos/<id>/view`, `/thumbnail` | the photo's copies |
| `DELETE /api/photos/<id>` | delete a photo |

A layer's name is unique (another layer's is 409) and at most 100 characters; its colour is
`#rrggbb` in lowercase, what `<input type="color">` gives. A note has a title of at most 200
characters, a text that may be empty, an `anchor` (`{element, side, x, y}`), a `view`
(`{eye, target, standing}`, `eye` and `target` as `{x, y, z}`) or null, and a `measurement`,
`{far_end: anchor}` on a saved measurement and null on any other note. A `PUT` replaces every field
but the photos, which only their own endpoints change, so the note as listed, less its `id`, is a
valid body: placing again, moving to another layer and saving or clearing the view are each that
one call with the change made in it. An edit never makes or unmakes a saved measurement: a
`measurement` given to a plain note, or null for a saved one, is 409.

The tables are `layers`, `notes`, `measurements` (the far end, keyed by its note) and `photos`,
from the Alembic revisions under `backend/alembic/versions/`. A note's view is seven columns, all
set or none. Deletes cascade in the database.

## In test mode

The panel reports through the template's test events, beside the house's own:

- `house.notes`, a `ui_state` each time the page hands the viewer its notes: the tags drawn, by id
  with their colour, the lost ids and the opened one;
- `notes.place`, a tap's anchor and point in placing mode, or no anchor and the reason;
- `notes.measure`, each measurement the ruler shows: each end's anchor and point, or the reason it
  has none, and the note being measured again;
- `notes.photos.add`, once the last photo chosen is answered: the ids added, in order, and how many
  were refused;
- the list loading of `notes.layers` and `notes.list`, and the forms `notes.layer.new`,
  `notes.layer.edit`, `notes.note.new` and `notes.note.edit`;
- `notes.tab`, a `ui_state` with the open tab, `notes` or `links`, as the panel loads and each time
  a tab opens.

The Links tab's own are [`share-links.md`](share-links.md) § In test mode.

The Playwright spec is `frontend/tests/house/notes-panel.spec.ts`, a phone's tests among it on an
emulated Pixel 7. Its photos are invented, generated by the spec, never photos of the house.
