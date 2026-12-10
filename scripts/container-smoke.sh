#!/usr/bin/env bash
# Container deployment acceptance: the generated image runs with no Boundry
# service and no FeltDB URL, and its state survives a container restart and a
# container replacement because it lives only on the named volume.
#
#   npx feltkit deploy --target container --yes     # writes .feltkit/deploy
#   docker build -t collab-space .feltkit/deploy
#   scripts/container-smoke.sh                     # PORT=3100 IMAGE=collab-space VOLUME=collab-space-smoke
#
# Writes request/response evidence to docs/evidence/container/smoke.json.
set -euo pipefail
IMAGE=${IMAGE:-collab-space}
PORT=${PORT:-3100}
VOLUME=${VOLUME:-collab-space-smoke}
NAME=collab-space-smoke
BASE="http://localhost:$PORT"
OUT="$(cd "$(dirname "$0")/.." && pwd)/docs/evidence/container"
mkdir -p "$OUT"
EVIDENCE=()

say() { printf '\n== %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; docker logs "$NAME" 2>&1 | tail -20 >&2; exit 1; }
note() { EVIDENCE+=("$(jq -n --arg step "$1" --argjson body "$2" '{step:$step, response:$body}')"); }

run() {
  docker run -d --name "$NAME" --network host -e PORT="$PORT" -e COLLAB_PUBLIC_ORIGIN="$BASE" -v "$VOLUME:/data" "$IMAGE" >/dev/null
  wait_up
}
wait_up() {
  for _ in $(seq 1 60); do curl -sf "$BASE/.well-known/collab-space" >/dev/null && return 0; sleep 1; done
  fail "server did not come up"
}
api() { # api <kind> <fn> <json-args> [token]
  curl -sf -X POST "$BASE/api/$1/$2" -H 'content-type: application/json' ${4:+-H "authorization: Bearer $4"} -d "{\"args\":$3}"
}

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker volume rm "$VOLUME" >/dev/null 2>&1 || true

say "start $IMAGE on fresh volume $VOLUME"
run
docker exec "$NAME" sh -c 'env | grep -E "^FELTDB_" && exit 1 || true' || fail "container sees FELTDB_* variables"
note "discovery" "$(curl -sf "$BASE/.well-known/collab-space" | jq '{protocol, apiVersion, origin}')"

say "sign up, create a workspace, place an object"
TOKEN=$(curl -sf -X POST "$BASE/api/auth/signup" -H 'content-type: application/json' \
  -d '{"email":"owner@example.org","password":"correct horse battery staple","name":"Owner"}' | jq -r .token)
[ -n "$TOKEN" ] && [ "$TOKEN" != null ] || fail "signup returned no token"
WS=$(api mutation workspaces:create '{"name":"Container Proof","slug":"container-proof"}' "$TOKEN")
RID=$(jq -r .value.rid <<<"$WS"); CANVAS=$(jq -r .value.config.defaultCanvas <<<"$WS")
OBJ=$(curl -sf -X POST "$BASE/v1/workspaces/$RID/objects" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"canvas\":\"$CANVAS\",\"type\":\"note\",\"x\":10,\"y\":20,\"content\":{\"text\":\"survives restarts\"}}")
ORID=$(jq -r .value.rid <<<"$OBJ")
[ -n "$ORID" ] && [ "$ORID" != null ] || fail "object create: $OBJ"
api mutation workspaces:update "{\"ref\":\"$RID\",\"visibility\":\"public\"}" "$TOKEN" >/dev/null
# Slice 2: a revision-checked move (revision 1 → 2).
MOVED=$(curl -sf -X PATCH "$BASE/v1/workspaces/$RID/objects/$ORID" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H 'If-Match: "1"' -d '{"x":30}') || fail "revision-checked move refused"
[ "$(jq -r .value.revision <<<"$MOVED")" = 2 ] || fail "move did not reach revision 2: $MOVED"
note "created" "$(jq -n --arg rid "$RID" --arg obj "$ORID" '{workspace:$rid, object:$obj}')"

check() { # check <label>
  local got
  got=$(curl -sf -H 'accept: application/json' "$BASE/v1/workspaces/container-proof/objects/$ORID") || fail "$1: anonymous read failed"
  [ "$(jq -r .value.content.text <<<"$got")" = "survives restarts" ] || fail "$1: object content lost: $got"
  [ "$(jq -r '.value.revision, .value.x' <<<"$got" | tr '\n' ' ')" = "2 30 " ] || fail "$1: revision or position lost: $got"
  # A write based on revision 1 is still stale: 409 CONFLICT stale_revision, nothing written.
  local stale
  stale=$(curl -s -o /dev/stdout -w ' %{http_code}' -X PATCH "$BASE/v1/workspaces/$RID/objects/$ORID" -H "authorization: Bearer $TOKEN" \
    -H 'content-type: application/json' -d '{"x":99,"baseRevision":1}')
  [ "${stale##* }" = 409 ] && [ "$(jq -r .error.details.reason <<<"${stale% *}")" = stale_revision ] || fail "$1: stale write not refused: $stale"
  [ "$(jq -r .rid <<<"$(api query workspaces:get "{\"ref\":\"$RID\"}" "$TOKEN" | jq .value)")" = "$RID" ] || fail "$1: owner session lost"
  note "$1" "$got"
  echo "ok: $1"
}
check "before restart"

say "docker restart"
docker restart "$NAME" >/dev/null; wait_up
check "after container restart"

say "remove the container, start a new one on the same volume"
docker rm -f "$NAME" >/dev/null
run
check "after container replacement"

printf '%s\n' "${EVIDENCE[@]}" | jq -s --arg image "$IMAGE" --arg volume "$VOLUME" '{image:$image, volume:$volume, steps:.}' > "$OUT/smoke.json"
docker rm -f "$NAME" >/dev/null
docker volume rm "$VOLUME" >/dev/null
say "PASS (evidence: docs/evidence/container/smoke.json)"
