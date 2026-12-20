# The house file: `model/house.yaml`

The house is data. `model/house.yaml` describes nr 46 in centimetres, and the viewer
generates every mesh from it. A change to the house ("the 6 panel window in the
kitchen is now 3 panels") is a small edit to this file.

This document is the contract between the model and the viewer. A field can be added
when one side needs it, as long as it is optional and is documented here in the same
commit. The meaning of an existing field never changes silently.

## Conventions

- **Units:** centimetres everywhere.
- **Plan coordinates:** `[x, y]`. `x` runs to the right and `y` runs up (away from the
  reader) on the ground-floor drawing (`assets/Begane grond.png`). The origin is a
  named corner of the house, documented in the comment at the top of `house.yaml`.
- **Height:** `z` runs up. `z = 0` is peil, the finished ground floor in the hall.
  A level's `elevation` is absolute. Heights inside an element (`base`, `sill`,
  `top`) are relative to the element's level, unless the field says absolute.
- **Ids:** lowercase, readable and stable, named after rooms and facades in Dutch
  as the drawings name them (`keuken-raam`, `bg-gevel-west`, `trap-hal`). The
  operator refers to elements by room and by what they are, so ids should make
  that kind of instruction easy to find. A note on the site is pinned to a face of
  an element by its id and a spot in the face's own frame ([`notes.md`](notes.md)):
  a renamed id loses the element's notes, and a changed frame, such as a wall's
  `from` and `to` swapped or a roof outline started at another point, moves them
  off their spots.
- **Comments:** a YAML comment is welcome wherever a value is a guess or comes from
  something other than a dimension chain.

## Top level

```yaml
name: Beusichem nr 46
levels: [...]
walls: [...]
openings: [...]
slabs: [...]
roofs: [...]
stairs: [...]
rooms: [...]
elevationUnderlays: [...]   # optional
```

## `levels`

```yaml
- id: bg
  name: Begane grond
  elevation: 0        # absolute z of the finished floor
  height: 265         # default wall height, from this floor to the next finished floor
  underlay:           # optional: the floor-plan drawing, to scale, on this level
    image: underlays/begane-grond.png    # relative to model/
    points:           # two pixels of the image and the plan points they sit on
      - { px: [812, 3301], at: [0, 0] }
      - { px: [3790, 3301], at: [1441, 0] }
```

The two `points` fix scale, rotation and position: a similarity transform with no
mirroring. Pixel `v` runs down the image, as in any image editor. An underlay image
is at most 4096 px on its longest side so phones can load it as a texture.

## `walls`

A wall is one straight segment.

```yaml
- id: bg-gevel-west
  level: bg
  from: [0, 0]
  to: [0, 1541]
  thickness: 27
  side: center        # center | left | right: where from→to runs. left/right is the
                      # face on that side when walking from `from` to `to`. Default center.
  base: 0             # bottom, relative to the level. Default 0.
  height: 265         # measured from `base` up: the wall spans base … base + height.
                      # Default: the level's height.
  top: [[0, 265], [770, 480], [1541, 265]]   # optional, replaces `height`: the top edge as
                      # [distance along the wall from `from`, height] pairs (gables, slopes).
                      # Heights are measured from `base`, like `height`.
  kind: exterior      # exterior | interior | parapet. Default interior. A styling hint.
  shape: rectangle    # optional: rectangle (default) | round. A round wall is the circle, or
                      # the stadium, inscribed in its footprint, from→to by `thickness`: a
                      # pipe or a column when `thickness` is its length. It joins no other wall.
                      # Its curved side is drawn smooth: no edge lines between its facets,
                      # only the outline of its top and bottom.
```

Walls that share an endpoint meet at a corner. Walls whose endpoint lies on another
wall form a T. The viewer joins both cleanly.

## `openings`

```yaml
- id: keuken-raam
  name: Keukenraam
  wall: bg-gevel-west
  type: window        # window | door | sliding-door | garage-door | opening | cladding
                      # `opening` is a hole with no frame (a passage). `cladding` is no
                      # hole: a recess `depth` deep in the wall's `face`, filled up to that
                      # face or `inset` short of it, where a cavity wall's outer leaf is left
                      # out and insulation and panels (Trespa) take its place. It has no frame or
                      # glass, is drawn in a colour of its own and stays solid in a section.
  offset: 34          # along the wall, from its `from` end to the near side of the opening
  width: 291
  sill: 90            # bottom of the opening, relative to the level. 0 for doors.
  height: 115
  panels: 6           # leaves across the width. Default 1.
  split: [43, 43, 205]   # optional: panel widths when they are not equal; sums to `width`
  transom: 30         # optional: a fixed top light of this height (bovenlicht)
  glazed: true        # optional, doors: true when the leaves are glass (a glazed terrace
                      # door). Default false for door and garage-door, whose leaves are
                      # drawn opaque; window and sliding-door are always glazed.
  hinge: left         # optional, doors: left | right, seen from the `left` side of the wall
  opens: left         # optional, doors: left | right, the side of the wall the leaf swings into
  shape: rectangle    # optional: rectangle (default) | triangle | sloped | round. A triangle has
                      # its vertical side, `height` tall from the sill, at the end named
                      # by `tall`, and its apex `width` away at half that height. With
                      # width = height / 2 the apex is a right angle and both slopes are
                      # 45° (the gable windows). A sloped opening is a rectangle whose
                      # top runs straight from `height` at the `tall` end down to `low`
                      # at the other end (a pane continuing a triangle's slope).
  tall: to            # with shape: triangle | sloped: from | to, the end of the opening
                      # nearer the wall's `from` or `to` point
  low: 456            # with shape: sloped: the height of the lower end, above the sill
  radius: 10          # with shape: round: the corner radius, at most half the shorter
                      # side. Default half the shorter side: a square opening is a
                      # circle, any other a stadium (a porthole)
  face: right         # with type: cladding: left | right, the face of the wall it is on
  depth: 13.5         # with type: cladding: how far it reaches into the wall from that face
  inset: 4            # optional, with type: cladding: how far its panels sit back from that
                      # face, less than `depth`; the recess shows reveals that deep. Default 0,
                      # flush with the face.
  note: free text
```

An opening that lies wholly inside a cladding of its wall, a window in a Trespa panel, goes
through the cladding's panels too: the panels have a hole of its outline, whose sides they
line themselves, the wall's reveals line the rest of the hole, from the other face to the back
of the panels, and nothing stands in the recess in front of them. An opening that lies only
partly over a cladding is an error the viewer warns about.

A roof window sits in a roof instead of a wall:

```yaml
- id: velux-slaapkamer-4
  type: roof-window
  roof: dak-zuid
  at: [650, 1100]     # plan position of its centre
  width: 78           # along the eave
  length: 118         # up the slope
```

## `slabs`

Floors, ceilings, flat roofs and terraces.

```yaml
- id: bg-vloer
  level: bg
  kind: floor         # floor | ceiling | terrace | roof
  outline: [[0, 0], [1441, 0], [1441, 1541], [0, 1541]]
  holes: [[[x, y], ...]]   # optional: stair openings, voids
  top: 0              # z of the top face, relative to the level
  thickness: 20
```

## `roofs`

A pitched roof is a set of planar faces in absolute 3D.

```yaml
- id: dak-zuid
  outline: [[0, 0, 540], [1441, 0, 540], [1441, 700, 834], [0, 700, 834]]
                      # the outer (top) surface, absolute z
  thickness: 25       # measured perpendicular to the face, inwards and down
```

## `stairs`

```yaml
- id: trap-hal
  name: Trap hal-overloop
  path: [[300, 400], [300, 700], [400, 760]]
                      # the walking line at the stair's centre, foot first.
                      # Two points: a straight flight. More: the steps wind round the bends.
  width: 85
  bottom: 0           # absolute z of the floor at the foot
  top: 265            # absolute z of the floor at the head
  steps: 14           # number of risers
  open: true          # optional: open risers, each tread a board with nothing under it.
                      # Default false: a closed stair, boxed in down to the floor at its foot.
```

## `rooms`

Rooms drive stepping into a room, the labels, the solid-room/ghost split and the plan
inset.

```yaml
- id: keuken
  name: Keuken
  level: bg
  outline: [[27, 27], [707, 27], [707, 434], [27, 434]]   # along the inner wall faces
  floor: 0            # relative to the level. -40 for the zitkuil.
  ceiling: 265        # height of the ceiling above the level's elevation
  outdoor: false      # optional: true for an outdoor area such as a terrace or the
                      # plaats. It has no ceiling of its own; `ceiling` then only
                      # bounds the volume the camera counts as inside the room.
```

## `elevationUnderlays` (optional)

A facade drawing placed upright on the facade it shows, for checking heights and
window positions.

```yaml
- id: gevel-entreezijde
  name: Gevel entreezijde
  image: underlays/gevel-entreezijde.png
  from: [0, 0]        # the facade line in plan, from the drawing's left end to its right end,
  to: [1441, 0]       # as seen by someone standing outside, looking at it
  points:             # two pixels and where they sit: distance along from→to, and absolute z
    - { px: [400, 2900], at: [0, 0] }
    - { px: [3500, 1100], at: [1441, 540] }
```
