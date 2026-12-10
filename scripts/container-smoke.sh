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
# Slice 3: an accepted decision with the note as evidence, and a commitment assigned to the owner.
DEC=$(curl -sf -X POST "$BASE/v1/workspaces/$RID/decisions" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"title\":\"Ship it\",\"statement\":\"We ship on the 1st.\",\"refs\":[{\"kind\":\"object\",\"rid\":\"$ORID\",\"relation\":\"supports\"}]}") || fail "propose refused"
DRID=$(jq -r .value.rid <<<"$DEC")
curl -sf -X POST "$BASE/v1/workspaces/$RID/decisions/$DRID/accept" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"baseRevision":1}' >/dev/null || fail "accept refused"
ME=$(api query workspaces:get "{\"ref\":\"$RID\"}" "$TOKEN" | jq -r .value.ownerId)
curl -sf -X POST "$BASE/v1/workspaces/$RID/commitments" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"title\":\"Write the release note\",\"assignee\":\"$ME\",\"refs\":[{\"kind\":\"decision\",\"rid\":\"$DRID\"}]}" >/dev/null || fail "commitment refused"
# ADR 016: a package instance (reference + configuration) from the checklist artifact's manifest.
MANIFEST_FILE="$(dirname "$0")/../tests/fixtures/checklist-1.0.0.manifest.json"
DIGEST=$(sha256sum "$MANIFEST_FILE" | cut -d' ' -f1)
PKG=$(jq -n --rawfile m "$MANIFEST_FILE" '{manifest:$m, config:{title:"Launch checks", maxItems:5}}' | \
  curl -sf -X POST "$BASE/v1/workspaces/$RID/packages" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' --data-binary @-) || fail "package introduce refused"
PRID=$(jq -r .value.rid <<<"$PKG")
note "created" "$(jq -n --arg rid "$RID" --arg obj "$ORID" --arg dec "$DRID" --arg pkg "$PRID" --arg digest "$DIGEST" '{workspace:$rid, object:$obj, decision:$dec, packageInstance:$pkg, artifactSha256:$digest}')"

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
  # Slice 3: where things stand is the same after the restart.
  local cont
  cont=$(curl -sf -H "authorization: Bearer $TOKEN" -H 'accept: application/json' "$BASE/v1/workspaces/$RID/continuity") || fail "$1: continuity view failed"
  [ "$(jq -r '.value.decisions.counts.accepted, .value.commitments.counts.open, .value.decisions.accepted.items[0].refs[0].rid' <<<"$cont" | tr '\n' ' ')" = "1 1 $ORID " ] || fail "$1: continuity lost: $cont"
  # ADR 016: the package reference and configuration survive; the export is format 3.
  local pkg
  pkg=$(curl -sf -H "authorization: Bearer $TOKEN" -H 'accept: application/json' "$BASE/v1/workspaces/$RID/packages/$PRID") || fail "$1: package read failed"
  [ "$(jq -r '.value.package.artifactSha256, .value.config.title' <<<"$pkg" | tr '\n' ' ')" = "$DIGEST Launch checks " ] || fail "$1: package instance lost: $pkg"
  [ "$(curl -sf -H "authorization: Bearer $TOKEN" -H 'accept: application/json' "$BASE/v1/workspaces/$RID/export" | jq -r .value.format)" = "collab-space.workspace/3" ] || fail "$1: export format"
  note "$1" "$(jq -n --argjson object "$got" --argjson continuity "$(jq '.value | {checkpoint, decisions: .decisions.counts, commitments: .commitments.counts}' <<<"$cont")" --argjson pkg "$(jq '.value | {rid, package: {id: .package.id, version: .package.version, artifactSha256: .package.artifactSha256}, config}' <<<"$pkg")" '{object:$object, continuity:$continuity, packageInstance:$pkg}')"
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
