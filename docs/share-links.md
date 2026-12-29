# Share links

The owner's links to some of the layers, as they are built: a link opens the house read-only, with
the layers it covers and their notes, to whoever holds its address, signed in or not. The owner
makes, edits and deletes the links in the notes panel's Links tab ([`notes.md`](notes.md)); the
address is `/s/<token>` on the site, and everything that page shows is read through the token. A
link's holder reads and adds nothing.

## A link

A link has a name, an expiry date, the layers it covers and a token.

- **The name** is the owner's: shown in the Links tab, never to the link's holder. It is at most 100
  characters, and two links may share one.
- **The expiry date** is the link's last day: the link opens all of that day and stops at midnight
  at its end, Amsterdam time (`opens_at` in `backend/app/services/share_link_service.py`). The
  server checks it on every request through the token. A link is made or edited only with an expiry
  date of today or later, in Amsterdam; an expired link stays listed until it is deleted, and moving
  its date to today or later makes its address work again.
- **The layers** are covered as they are now, not as they were when the link was made: a note added
  later to one of them reaches the holder, a layer made later does not until the link is edited to
  cover it, and a deleted layer drops out of every link that had it. A link whose layers were all
  deleted opens the house with no layers.
- **The token** is 256 random bits (`secrets.token_urlsafe(32)`), and the link's address is the
  site's origin and `/s/<token>`. The backend keeps only the token's SHA-256, so what the database
  holds opens no link, and the address is shown once, as the link is made, and never again: a lost
  address is a link to delete and make anew. An edit never changes the token. A deleted link leaves
  nothing behind, and its address opens nothing.

## The Links tab

The notes panel's Links tab (`frontend/src/components/notes/share-links.tsx`) lists the links and
makes new ones. It is mounted only while it is open, so the list is fetched when the tab opens.

**Making a link.** "New link" makes a link of the layers shown on the page at that moment, which the
form names; with no layer shown it is disabled, and the tab says to show one, or to make one, in the
Notes tab. The form asks a name and an expiry date, both required. The date starts empty and its
earliest day is today in Amsterdam, so the browser refuses a past date before the server would. Once
made, the link's address shows with a Copy button and the warning that it is not shown again, until
the owner presses Done, leaves the tab or reloads the page.

**The list.** Every link, in the order they were made, with its name, its expiry date, "Expired" on
one whose date has passed, and its layers, each by its colour and name; one whose layers were all
deleted says so. A link is edited in place: its name, its expiry date and its layers, picked by a
checkbox each among all the owner's layers, with Save disabled while none is picked. An expired
link's edit is refused until its date moves to today or later. A link is deleted after a
confirmation, and its address opens nothing from then on.

## The share page

`/s/<token>` (`frontend/src/routes/s.$token.tsx`, `frontend/src/components/share/`) is the site's
one public route: it asks for no login and never sends to one ([`site.md`](site.md) § The owner's
login). Whoever opens it, signed out, signed in without the owner's role, or the owner, sees the
same page, since all it reads goes through the token.

It is the house as on the home page, with the viewer's toolbar and plan inset, under a header with
no user menu, and beside it a read-only notes panel: the link's layers, each shown or hidden by its
checkbox and all shown when the page loads, and the notes of the layers shown, in the order they
were placed. Opening a note flies the house to its saved view, or with none to its spot, a saved
measurement framed at both ends; opened, it shows its text and its photos one at a time. A click on a
photo opens the photo viewer ([`notes.md`](notes.md) § The notes panel), and a click on a tag its
note. On a phone the panel is a drawer at the bottom of the page, opened with "Show
the notes", and a tag tapped opens it at its note. Nothing on the page writes: no placing, no saving
a measurement, no change to a layer, a note, its view or its photos, and the panel has no tabs. A
note whose anchor went away shows its alert without the owner's ways out.

A token that opens nothing, unknown, expired or deleted, shows a page that says "This link does not
work" and that it may have expired or been deleted, and none of the house. Only the token's 404
reads so; any other failure is thrown to the router.

## The API

The owner's endpoints are behind the owner's login, as the notes' are ([`notes.md`](notes.md)
§ The API): 401 for a visitor not signed in, 403 for a user without the `admin` role.

| Endpoint | Does |
|---|---|
| `GET /api/share-links` | every link in the order made, `{id, name, expiry_date, expired, layer_ids}`, its layers in their order; never its token |
| `POST /api/share-links` | make a link, `{name, expiry_date, layer_ids}`: 201 with `{share_link, token}`, the one response that carries the token |
| `PUT /api/share-links/<id>` | replace a link's name, expiry date and layers, the same body; its token stays |
| `DELETE /api/share-links/<id>` | delete a link |

A name is trimmed and 1 to 100 characters, an expiry date is `YYYY-MM-DD`, and `layer_ids` holds at
least one layer, a layer given twice covered once. A body that breaks these is 400, a layer or a
link that does not exist 404, and an expiry date before today, Amsterdam time, 409, on an edit as on
a make.

The token's endpoints (`backend/app/api/share.py`) are `@public` and `@no_role_check` on the API
blueprint, so they answer a caller signed out, one signed in without `admin`, and the owner alike:
the token is their only gate.

| Endpoint | Does |
|---|---|
| `GET /api/share/<token>` | `{layers, notes}`: the link's layers, lowest order first, each `{id, name, colour, sort_order}`, and their notes as `GET /api/notes` gives them, in the order placed, each photo's `view_url` and `thumbnail_url` under the token |
| `GET /api/share/<token>/photos/<id>/view`, `/thumbnail` | a photo's copies, for a photo in one of the link's layers |

Whatever the token does not open answers one 404, error `Share link was not found`, code
`RECORD_NOT_FOUND`: a token unknown, expired or deleted, and a photo outside the link's layers or
none at all. The token's endpoints never answer 401 or 403. Through the token a photo is served only
as its copies, never as uploaded, with `Cache-Control: private, no-cache`, so that every request
reaches the expiry check. Nothing under the token writes.

The tables are `share_links` (the name, the token's SHA-256 in hex, unique, and the expiry date) and
`shared_layers`, a row per link and layer it covers, from revision `0003`; deleting a link or a
layer deletes its rows there in the database.

## In test mode

The share page gives the house's events ([`site.md`](site.md) § The house on the site) and
`house.notes` ([`notes.md`](notes.md) § In test mode) as the home page does, and `share`, its list
loading, ready with how many layers and notes the link opens. The Links tab gives:

- `notes.links`, its list loading, and the forms `notes.links.new` and `notes.links.edit`;
- `notes.links.copy`, a `ui_state` once a Copy is answered: whether the address reached the
  clipboard.

`PUT /api/testing/share-links/<id>/expiry-date` with `{expiry_date}` sets a link's expiry date to
any date, a past one included, which the owner's API refuses, and answers 204. It answers only a
backend under `FLASK_ENV=testing` on a stage other than prd; elsewhere it is a 400.

The Playwright specs are `frontend/tests/share/share-page.spec.ts`, the share page, and the
`Links tab` describes of `frontend/tests/house/notes-panel.spec.ts`, each with a phone's tests on an
emulated Pixel 7. Their photos are invented.
