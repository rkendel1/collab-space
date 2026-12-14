# Uploads, mentions, facilitation, calls, AI, Slack and Jira

These run on FeltKit's runtime (`feltkit dev|start`). They are not part of the AppBoundry artifact.

## Using them

| Feature | How |
|---|---|
| Images and files | **More → Upload**, or drop or paste files onto the canvas. Up to 10 MB each. PNG, JPEG, GIF, WebP and AVIF show as pictures; everything else is a file item with **Download**. |
| @mentions | In a comment, type `@` and pick a name. The person finds it under **Notifications**, and so does the author of a comment you reply to. |
| Timer | **More → Timer**. Everyone on the canvas sees the same countdown; editors can pause, add a minute or stop it. |
| Voting | **More → Voting**, then votes per person. Anyone with access votes on items. Who voted for what is never shown; totals appear when an editor ends the vote. |
| Video call | **Start call** (bottom right). One call per workspace, up to eight people, peer to peer. |
| AI | **More → AI**: suggest notes, summarize, or group notes and cards into frames by theme. It works on the selection, or the whole canvas. |
| Slack and Jira | **More → Integrations**: post the selected items to a channel; create a Jira issue from an item; import an issue as a card and refresh it. |

## What the operator configures

Uploads, mentions, the timer, voting and calls need nothing. The rest is off until configured.

### AI

```sh
npx feltkit model set --provider anthropic --model claude-opus-5-5 --api-key-stdin   # add --env production
```

Any provider FeltKit supports works (`openai`, `ollama`, `custom`, …). The text of the items being worked on is
sent to that provider. Each person may make 10 requests a minute of each kind. The model only proposes: notes,
frames and moves are written by the person's browser, attributed to them and undoable.

### Slack

Create a Slack app with the `chat:write` scope, install it, and invite it to the channels.

```sh
FELTKIT_CREDENTIAL_SLACK=xoxb-…                 # or: npx feltkit credential set slack
COLLAB_SPACE_SLACK_CHANNELS=general,planning    # only these may be posted to
```

### Jira

```sh
JIRA_BASE_URL=https://yoursite.atlassian.net
FELTKIT_CREDENTIAL_JIRA=$(printf 'you@example.com:API_TOKEN' | base64)
COLLAB_SPACE_JIRA_PROJECTS=ABC,OPS              # only these may be read or written
# JIRA_AUTH_SCHEME=Bearer                       # for a Data Center personal access token
```

**Who can use these:** anyone who can edit a workspace, and any signed-in person can make a workspace of their
own. The Slack token and Jira account are the installation's, shared by everyone, so the allowlists are what bound
them. Issues are created and read as that Jira account.

### Video calls across networks

```sh
COLLAB_SPACE_ICE_SERVERS='[{"urls":"stun:stun.example.com:3478"},{"urls":"turn:turn.example.com:3478","username":"…","credential":"…"}]'
```

Without it, browsers can only reach each other directly: fine on one network, often not across the internet.
Browsers allow the camera only over https (or on localhost). TURN credentials are given to everyone who joins.

## Limits

- Uploaded files are not inside a workspace export, and deleting an item does not delete its file.
- Visitors of a public workspace who are not signed in do not see uploaded files.
- A download link stays usable for up to five minutes after access is revoked.
- The notification list is checked every five seconds.

## Permissions added

Members and agents: `files.read`, `files.write`, `notifications.read`, `notifications.update`. They are used only
through this app's functions, which check the workspace first. Members also: `integrations.use`, and
`feltkit.agent.write`, which FeltKit requires to record each model generation as the person's own task.

## Testing

`tests/features.test.ts` covers what the server enforces. `tests/e2e/features.e2e.mjs` covers the browser; its AI,
Slack and Jira cases run against stand-ins it serves on port 3122, never the real services. To include them, start
the server with the variables above pointing at `http://127.0.0.1:3122` (`SLACK_API_URL` and `JIRA_BASE_URL`,
channel `general`, project `ABC`, any credential), choose
`npx feltkit model set --provider custom --model test-model --endpoint http://127.0.0.1:3122 --api-key-stdin`, and
run the test with `COLLAB_E2E_STUBS=1`. Do this in a scratch copy: it changes the development model.
