# Slice documentation plan

Which documentation surfaces a shipped slice brings up to date, and the rules for each. This is the
doc `.aiworkflowrc` names as `doc_phase.plan`: the run loop's doc phase is "read this and execute
it", working from the whole slice's merged diff.

Work the diff, not a checklist. A surface below is owed an update only when the slice's changes
actually reached it.

## The surfaces

### 1. `docs/`

[`plan.md`](plan.md) is the project's spec: the phases, the viewer's design and the Decisions.
It is the input the work is built from, and changes as a ruling changes it: a Decision the operator
changed in the slice's triage, planning or run is rewritten where it stands, and an item the slice
settled comes off its list of what is still open. The rest of it this phase leaves alone; a passage
the build departed from with no ruling behind it is named in the close-out report instead.

[`house-format.md`](house-format.md) is the format of `model/house.yaml`, the contract between the
model and the viewer. The phase that added or changed a field documented it in the same commit;
this phase checks the doc against what shipped in the parser and the types
(`frontend/viewer/src/house/`) and brings it in line where they differ, every field, default and
meaning.

As slices build something new, its design as built lands in a topic doc of its own here, one
subject each, and a topic doc never points a reader back at `plan.md` for how something works. This
repo is public and the spec repo is not, so a doc here has to stand on its own.

The change discipline, this plan and the slice testing strategy live here too. A slice that changes
what they describe (a suite added to the manifest, a new kind of check, a deployment that now
exists) updates them.

### 2. The viewer's own documentation

The usage headers of `frontend/viewer/scripts/*.ts` (what each suite does, its flags, and for the
screenshots the list of views), the doc comments on the public API in `frontend/viewer/src/index.ts`
and on what it exports (`ViewerOptions` with its defaults, the named views on `setView`), and the
header comment of `model/house.yaml`, which states the file's origin and conventions. A slice that
changed a flag, a view, an option, a default or a convention keeps them true.

### 3. `CLAUDE.md`

Loaded every turn by every agent the pipeline spawns, so it stays at about one screen and states
each fact once. This phase leaves it alone unless the repo's shape changes (a part added or gone,
a new topic doc taking its line under the docs it points to) or a standing rule it states changes.
When a new standing rule belongs there, something else moves out to a `docs/` topic doc so that the
file does not grow. Nothing the pipeline reads by machine goes in it; that is `.aiworkflowrc`'s
job.

### 4. 3DHouseDeploy's `README.md`

The phase that changes the deploy repo, `../3DHouseDeploy`, keeps its README true. Where the slice
changed that repo, this phase mends a gap it finds in the README in a commit of its own there, which
the test phase pushes with the slice's other commits. A README changes no Terraform, so it asks for
no plan Job ([`CLAUDE.md`](../CLAUDE.md) § The deploy repo). Where the slice did not change the
repo, nothing would push that commit: the gap goes to the close-out report, for the operator to
land, and so does any other change this phase finds the repo needs.

## What "up to date" means here

**State the design as it is**, as implemented, not as the slice planned it. Where the
implementation diverged from the plan or from `plan.md`, the doc describes what shipped, and the
close-out report names the divergence. No changelog entries, no "as of" a slice, no tombstones for
superseded conventions: rewrite the doc instead, per [`change-discipline.md`](change-discipline.md).

**Ground every claim in the shipped source.** A doc sentence that cannot be checked against the
merged tree does not go in.

**Nothing private goes in.** No photo of the house, no excerpt of a real note, and no secret:
examples are invented.

## Gates

From the repo root:

```bash
kc project build      # unchanged and green: the doc phase must not have moved code
kc project test       # the model still parses and renders after a comment edit in house.yaml
```

A `kc project` verb prints its output only on failure, so read its exit code directly. Check that
relative links resolve. Then commit. If the slice's own folder in `../3DHouseSpecs` needs anything,
commit there separately: it is a separate git repo, and a working tree shared by several sessions,
so stage files by name.

## When there is little to do

A slice that changed no design, no convention and no reader-facing surface owes nothing here, and
saying so plainly is the correct outcome. A correction to `model/house.yaml` alone usually owes
nothing. Do not invent doc work to fill the phase.
