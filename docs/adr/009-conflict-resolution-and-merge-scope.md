# ADR 009: Conflict resolution in the client; three-way merge only for text

Status: accepted (Slice 2)

## Context
The server refuses a stale write (ADR 008). Something must then decide what happens to the user's edit.
Requirements:
- Never silently discard an edit.
- Preserve the draft.
- Show the other change.
- Offer "use server version / keep mine / reconcile manually".
- Merge text only where it is safe, and never merge arbitrary structured objects.

## Decision
- **The server never merges.** It refuses, and returns the current object. Merging is a proposal the client
  shows. The user applies it, and the result is written with `baseRevision` = the revision just seen, so it is
  checked again. If someone changed the object meanwhile, the dialog comes back with the newer version.
- **Text merge is line-based diff3** (`merge3` in `shared/merge.ts`, LCS over lines, bounded at 4M cells).
  It returns clean or conflicting, never conflict markers in saved content. It applies only to the text
  fields declared in `MERGEABLE_TEXT`: note `text`, card `title` and `body`.
- **Structured content is not merged.** In `mergeContent`, a key changed on one side only takes that side. A
  key changed on both sides is merged only if it is a declared text field and the line merge is clean.
  Anything else (a colour, a URL, an app's config) makes the merge unclean. Links, images and app objects
  have no mergeable text, so they are never merged.
- **UI** (`src/Canvas.tsx`):
  - *Content (note or card), stale:* a dialog shows "your version", "saved version (by whom)" and, when the
    merge is clean, "both combined". The choices are:
    - *Use saved version*: drops the draft, by the user's choice.
    - *Keep my version*: the user's changed keys, applied on top of the saved version.
    - *Use both combined*: offered only when the merge is clean.
    - *Reconcile manually*: an editor prefilled with the combined text or the user's own.
  - *Content, deleted while editing:* the text is shown. The user can put it back as a new object (same
    place) or copy it.
  - *Content, refused for another reason* (access revoked, validation): the text is shown, with Try again or
    Copy.
  - *Move, resize, layer, colour or delete on a stale revision:* the user's draft stays on screen and a bar
    names who changed what. *Apply my change* re-sends based on the current revision; *Keep theirs* drops the
    draft.
  - *While editing:* if someone saves the same object, a notice says so at once. Nothing is lost, and the user
    compares versions when saving.
- A tab that just wrote an object uses its own write's revision as the base for its next gesture
  (`ownRevision`), so quick successive edits do not conflict with themselves.

## Consequences
- Merges are deterministic and reviewable; no model is involved.
- Character-level concurrent typing inside one note is not merged live: edits meet at save time. That is the
  documented scope ("full document editing" is a non-goal). A live text CRDT would be a different decision.
- Verified in a real browser with two sessions (`tests/e2e/collab.e2e.mjs`):
  - disjoint edits combine;
  - overlapping edits are not combined and are reconciled manually;
  - a stale move is held and then applied;
  - a move and a text edit from the same base both land;
  - deleted while editing → put back.
