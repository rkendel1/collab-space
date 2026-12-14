# The canvas

## What is on it

| Item | Content |
|---|---|
| `note` | `text`, `color` |
| `text` | `text`, `color`, `size` (`s` `m` `l` `xl`), `align` |
| `shape` | `shape` (27 kinds, `SHAPE_KINDS`), `text`, `color`, `stroke`, `dashed`, `size`, `align` |
| `frame` | `title`, `color`. Items on a frame move with it; frames are the slides of Present |
| `table` | `text`: one row per line, cells separated by `\|`, so concurrent edits merge like a note's |
| `draw` | `points` (fractions of the box), `color`, `width`, `head: "arrow"`, `highlight` |
| `stamp` | `emoji` |
| `comment` | `text`, `parent` (the comment replied to), `resolved`. The author is the object's `createdBy` |
| `card`, `link`, `image` | as before |
| `embed` | `url`, `title`: a running web app, by address |
| `app` | a package instance (ADR 016) |

Any item except a package instance may also carry `link` (an `http(s)` URL or a `/w/…` path), `group`, `locked`
and `rotation`. `locked` stops the canvas from moving or deleting an item. It is not a permission: an editor can
unlock it, and the API does not enforce it.

## Connectors

A connector is a [relationship](API.md) between two objects, so a relationship written by an agent is drawn too.
`label`, `style {line, start, end, dashed, color, width}`, `fromSide` and `toSide` say how. Deleting either end
deletes the connector. Connectors have no revision: the last write to a field wins.

## Using it

- **Add:** the toolbar. Double-click empty canvas for a sticky note. Paste or drop text, a web address or an image address.
- **Connect:** drag from a selected item's blue dot, or use Connect and click two items. Dropping on empty canvas
  makes a connected item.
- **Select:** click, Shift-click, or Shift-drag an area. Drag empty canvas to pan.
- **Keys:** `V` select, `N` note, `T` text, `S` rectangle, `L` connect, `P` pen, `F` frame, `C` comment, arrows nudge,
  `Enter` edit, `Delete`, `⌘Z` / `⇧⌘Z`, `⌘C` / `⌘V` / `⌘D`, `⌘A`, `⌘G` / `⇧⌘G`.
- **Undo** covers this tab's own steps. It is refused if someone else changed the same thing since.

## Embedded apps

The frame is sandboxed. A page of this deployment's own origin is framed without its origin, so it cannot act as
the signed-in person. Sites that send `X-Frame-Options` or `frame-ancestors` show blank; **Open** still works.
Everyone who views the canvas loads the embedded address.

Uploads, AI, Slack and Jira, the timer, voting, video calls and @mentions are in [FEATURES.md](FEATURES.md).

## Not here (compared with Miro)

- Integrations other than Slack and Jira (Drive, Teams and so on), and anything coming back from them
  automatically: an imported Jira card is refreshed when you ask.
- Mentions by e-mail or in Slack: they appear in the in-app list.
- Screen sharing or recording in calls; calls of more than eight people.
- Connector ends that are not attached to an item (use the line or arrow drawing tools).
- Resizing several items at once, free rotation (45° steps only), alignment guides.
- Exports name embedded apps, links, images and files instead of picturing them.
- Search covers the current canvas.
