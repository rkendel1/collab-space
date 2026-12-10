#!/usr/bin/env bash
# Container replacement for the AppBoundry installation (Slice 5): state lives only on the named volume, so a
# removed container and a new one on the same volume serve the same records, revisions and history.
#
#   npm run build:artifact
#   docker build -f artifact/container/Dockerfile -t collab-space-appboundry .
#   scripts/artifact-container-smoke.sh          # PORT=3200 IMAGE=collab-space-appboundry VOLUME=cs-appboundry-smoke
#
# Writes evidence to docs/evidence/artifact-container/smoke.json.
set -euo pipefail
IMAGE=${IMAGE:-collab-space-appboundry}
PORT=${PORT:-3200}
VOLUME=${VOLUME:-cs-appboundry-smoke}
NAME=cs-appboundry-smoke
BASE="http://localhost:$PORT"
OUT="$(cd "$(dirname "$0")/.." && pwd)/docs/evidence/artifact-container"
mkdir -p "$OUT"
EVIDENCE=()

say() { printf '\n== %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; docker logs "$NAME" 2>&1 | tail -20 >&2; exit 1; }
note() { EVIDENCE+=("$(jq -n --arg step "$1" --argjson body "$2" '{step:$step, response:$body}')"); }
admin() { docker run --rm -v "$VOLUME:/data" --entrypoint appboundry "$IMAGE" "$@" --state /data/state; }
run() { docker run -d --name "$NAME" --network host -e PORT="$PORT" -v "$VOLUME:/data" "$IMAGE" >/dev/null; wait_up; }
wait_up() {
  for _ in $(seq 1 60); do curl -sf "$BASE/_appboundry/health" >/dev/null && return 0; sleep 1; done
  fail "host did not come up"
}
api() { # api <kind> <fn> <json-args> <token>
  curl -sf -X POST "$BASE/api/$1/$2" -H 'content-type: application/json' -H "authorization: Bearer $4" -d "{\"args\":$3}"
}

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker volume rm "$VOLUME" >/dev/null 2>&1 || true

say "install: bootstrap, a user, a session (all on the volume)"
admin admin bootstrap --operator op --artifact /app/collab-space.app >/dev/null
admin admin users add ada --role member --name "Ada Lovelace" --type user >/dev/null
TOKEN=$(admin admin sessions issue --user ada | grep -oE 'abs_[A-Za-z0-9_-]+' | head -1)
[ -n "$TOKEN" ] || fail "no session issued"

say "container 1: create work"
run
FIRST_ID=$(docker inspect -f '{{.Id}}' "$NAME")
W=$(api mutation workspaces:create '{"name":"Container replacement"}' "$TOKEN")
WRID=$(jq -r .value.rid <<<"$W")
C=$(api query canvases:list "{\"ref\":\"$WRID\"}" "$TOKEN" | jq -r '.value.items[0].rid')
O=$(api mutation objects:create "{\"ref\":\"$WRID\",\"canvas\":\"$C\",\"type\":\"note\",\"x\":10,\"y\":10,\"content\":{\"text\":\"v1\"}}" "$TOKEN")
ORID=$(jq -r .value.rid <<<"$O")
api mutation objects:update "{\"rid\":\"$ORID\",\"content\":{\"text\":\"v2\"},\"baseRevision\":1}" "$TOKEN" >/dev/null
D=$(api mutation decisions:propose "{\"ref\":\"$WRID\",\"title\":\"Keep state on the volume\"}" "$TOKEN")
DRID=$(jq -r .value.rid <<<"$D")
api mutation decisions:accept "{\"rid\":\"$DRID\",\"baseRevision\":1}" "$TOKEN" >/dev/null
snap() {
  jq -n --argjson o "$(api query objects:get "{\"rid\":\"$ORID\"}" "$TOKEN")" --argjson d "$(api query decisions:get "{\"rid\":\"$DRID\"}" "$TOKEN")" \
    --argjson h "$(api query workspaces:history "{\"ref\":\"$WRID\",\"limit\":500}" "$TOKEN")" \
    '{object:{rid:$o.value.rid, revision:$o.value.revision, text:$o.value.content.text}, decision:{rid:$d.value.rid, status:$d.value.status, revision:$d.value.revision, decidedBy:$d.value.decidedBy.id}, history:($h.value.items|length), lastSeq:($h.value.items|last|.seq)}'
}
BEFORE=$(snap)
note "container 1 ($FIRST_ID)" "$BEFORE"

say "remove container 1; start container 2 on the same volume"
docker rm -f "$NAME" >/dev/null
run
SECOND_ID=$(docker inspect -f '{{.Id}}' "$NAME")
[ "$FIRST_ID" != "$SECOND_ID" ] || fail "same container"
AFTER=$(snap)
note "container 2 ($SECOND_ID)" "$AFTER"
[ "$BEFORE" = "$AFTER" ] || fail "state differs after replacement: $BEFORE vs $AFTER"
STALE=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/mutation/objects:update" -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -d "{\"args\":{\"rid\":\"$ORID\",\"content\":{\"text\":\"stale\"},\"baseRevision\":1}}")
note "stale write after replacement" "{\"status\":$STALE}"
[ "$STALE" = "409" ] || fail "stale write not refused ($STALE)"

docker rm -f "$NAME" >/dev/null
docker volume rm "$VOLUME" >/dev/null
printf '%s\n' "${EVIDENCE[@]}" | jq -s --arg image "$IMAGE" '{recordedAt:(now|todate), image:$image, steps:.}' >"$OUT/smoke.json"
say "PASS: same records, revisions, history and session after container replacement ($OUT/smoke.json)"
