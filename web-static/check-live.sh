#!/usr/bin/env bash
# check-live.sh — is the live pitch-coach site working? Costs nothing: runs no review.
# Exit 0 = all ok. Run on its own, or as the last step of deploy-pitch-coach.sh.
set -uo pipefail
BASE="https://aiguys.tech/pitch-coach"
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/server.env"
SSHOPT=(-i "$SSH_KEY" -o ConnectTimeout=20)
fail=0

check() { # name, wanted, got
  if [[ "$3" == "$2" ]]; then echo "  ok    $1"; else echo "  FAIL  $1 (got $3, wanted $2)"; fail=1; fi
}
code() { curl -s -m 20 -o /dev/null -w '%{http_code}' "$@"; }

check "page loads"                    200 "$(code "$BASE/")"
check "review server answers"         200 "$(code "$BASE/critique.php")"
check "coach server answers"          200 "$(code "$BASE/coach.php")"
check "blank deck refused"            400 "$(code -X POST -H 'content-type: application/json' --data '{"text":""}' "$BASE/critique.php")"
check "blank coach message refused"   400 "$(code -X POST -H 'content-type: application/json' --data '{"action":"chat","messages":[]}' "$BASE/coach.php")"

# Key and model: Anthropic's token-counting call is free. It runs on the server, where
# the key is; the key goes to curl on stdin, so it is never printed or put on a command line.
MODEL="$(grep -o "const MODEL = '[^']*'" "$HERE/critique-server.js" | cut -d"'" -f2)"
got="$(ssh "${SSHOPT[@]}" "$HOST" bash -s -- "$MODEL" <<'REMOTE'
printf 'x-api-key: %s\n' "$(cat /root/pitch-coach/.secrets/anthropic_key)" |
  curl -s -m 20 -o /dev/null -w '%{http_code}' -H @- \
    -H 'anthropic-version: 2023-06-01' -H 'content-type: application/json' \
    --data "{\"model\":\"$1\",\"messages\":[{\"role\":\"user\",\"content\":\"hi\"}]}" \
    https://api.anthropic.com/v1/messages/count_tokens
REMOTE
)"
check "key works with model $MODEL"   200 "$got"

[[ $fail == 0 ]] && echo "LIVE OK" || echo "LIVE CHECK FAILED"
exit $fail
