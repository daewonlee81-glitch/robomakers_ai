#!/usr/bin/env bash
# Live smoke test for the `chat` Edge Function (Task 5). Run between 07:00 and 23:00 KST.
#
# Required env:
#   SUPABASE_URL              e.g. https://doxvjjdfxgkwyxxrenml.supabase.co
#   SUPABASE_PUBLISHABLE_KEY  sb_publishable_...
#   STUDENT_TOKEN             access token of the test student TEST-01 (consent_on set, active)
# Optional env (needed for checks 2, 3, 5 which change the student row; skipped without it):
#   SUPABASE_SECRET_KEY       service-role / sb_secret_... key. Never commit it.
#
# Needs: bash, curl, python3. Costs a few cents of API usage. Exit code = number of failed checks.
set -uo pipefail

: "${SUPABASE_URL:?set SUPABASE_URL}"
: "${SUPABASE_PUBLISHABLE_KEY:?set SUPABASE_PUBLISHABLE_KEY}"
: "${STUDENT_TOKEN:?set STUDENT_TOKEN}"
SECRET="${SUPABASE_SECRET_KEY:-}"

FN="$SUPABASE_URL/functions/v1/chat"
REST="$SUPABASE_URL/rest/v1"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0
FAIL=0

ok() { echo "  PASS: $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL: $*"; FAIL=$((FAIL + 1)); }
skip() { echo "  SKIP: $*"; }

# python helper: read JSON from stdin, print an expression of `j`
pj() { python3 -c "import json,sys; j=json.load(sys.stdin); print($1)"; }

UID_="$(python3 - "$STUDENT_TOKEN" <<'EOF'
import base64, json, sys
p = sys.argv[1].split('.')[1]
p += '=' * (-len(p) % 4)
print(json.loads(base64.urlsafe_b64decode(p))['sub'])
EOF
)"
echo "student uid: $UID_"

# chat <json-body> [extra curl args...] → writes $TMP/body, echoes HTTP status
chat() {
  local body="$1"; shift
  curl -s -o "$TMP/body" -w '%{http_code}' "$@" -X POST "$FN" \
    -H "Authorization: Bearer $STUDENT_TOKEN" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
    -H 'Content-Type: application/json' --data-binary "$body"
}
# GET as the student (RLS: own rows only)
sget() {
  curl -s "$REST/$1" -H "Authorization: Bearer $STUDENT_TOKEN" -H "apikey: $SUPABASE_PUBLISHABLE_KEY"
}
# PATCH the student row with the secret key
admin_patch_student() {
  local auth=()
  [[ "$SECRET" == eyJ* ]] && auth=(-H "Authorization: Bearer $SECRET")
  curl -s -o /dev/null -w '%{http_code}' -X PATCH "$REST/students?id=eq.$UID_" \
    -H "apikey: $SECRET" ${auth[@]+"${auth[@]}"} -H 'Content-Type: application/json' \
    -H 'Prefer: return=minimal' --data-binary "$1"
}
msg_count() {
  curl -s -o /dev/null -D - "$REST/messages?select=id&student_id=eq.$UID_" \
    -H "Authorization: Bearer $STUDENT_TOKEN" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
    -H 'Prefer: count=exact' -H 'Range: 0-0' | tr -d '\r' | awk -F/ 'tolower($0) ~ /^content-range/ {print $2}'
}
last_event() { grep '^data: ' "$TMP/body" | tail -1 | sed 's/^data: //'; }
json_str() { python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$1"; }

STUDENT_ROW="$(sget "students?id=eq.$UID_&select=active,consent_on,daily_limits")"
echo "student row: $STUDENT_ROW"
if ! echo "$STUDENT_ROW" | python3 -c 'import json,sys; j=json.load(sys.stdin); sys.exit(0 if isinstance(j, list) and j else 1)' 2>/dev/null; then
  echo "cannot read the student row — check SUPABASE_URL / STUDENT_TOKEN (expired?)" >&2
  exit 99
fi
ORIG_CONSENT="$(echo "$STUDENT_ROW" | pj 'json.dumps(j[0]["consent_on"])')"
ORIG_LIMITS="$(echo "$STUDENT_ROW" | pj 'json.dumps(j[0]["daily_limits"])')"

echo "1. robot_chat → 200 + done, user+assistant rows, cost_usd > 0"
code="$(chat '{"feature":"robot_chat","text":"SPIKE 모터를 90도만 돌리려면 어떻게 해요?"}')"
done1="$(last_event)"
if [[ "$code" == 200 ]] && echo "$done1" | grep -q '"type":"done"'; then
  ok "200, last event done"
  MID="$(echo "$done1" | pj 'j["messageId"]')"
  CID="$(echo "$done1" | pj 'j["conversationId"]')"
  rows="$(sget "messages?conversation_id=eq.$CID&role=in.(user,assistant)&select=id,role,cost_usd,output_tokens&order=id")"
  n="$(echo "$rows" | pj 'len(j)')"
  cost="$(echo "$rows" | pj "next((r['cost_usd'] for r in j if str(r['id'])=='$MID'), 0)")"
  [[ "$n" == 2 ]] && ok "2 rows (user+assistant)" || bad "expected 2 rows, got $n: $rows"
  python3 -c "import sys; sys.exit(0 if float('$cost') > 0 else 1)" && ok "cost_usd=$cost" || bad "cost_usd=$cost"
else
  bad "status $code, last event: $done1 / body: $(head -c 300 "$TMP/body")"
fi

echo "2. active=false → 403 not_active"
if [[ -n "$SECRET" ]]; then
  admin_patch_student '{"active":false}' >/dev/null
  code="$(chat '{"feature":"robot_chat","text":"안녕"}')"
  [[ "$code" == 403 ]] && grep -q '"not_active"' "$TMP/body" && ok "403 not_active" || bad "status $code $(cat "$TMP/body")"
  admin_patch_student '{"active":true}' >/dev/null
else
  skip "set SUPABASE_SECRET_KEY (or run: update students set active=false where code='TEST-01')"
fi

echo "3. consent_on = null → 403 no_consent"
if [[ -n "$SECRET" ]]; then
  admin_patch_student '{"consent_on":null}' >/dev/null
  code="$(chat '{"feature":"robot_chat","text":"안녕"}')"
  [[ "$code" == 403 ]] && grep -q '"no_consent"' "$TMP/body" && ok "403 no_consent" || bad "status $code $(cat "$TMP/body")"
  admin_patch_student "{\"consent_on\":$ORIG_CONSENT}" >/dev/null
else
  skip "set SUPABASE_SECRET_KEY"
fi

echo "4. 12,001 chars → 429 too_long, no new messages rows"
before="$(msg_count)"
long="$(python3 -c "print('a'*12001)")"
code="$(chat "{\"feature\":\"robot_code\",\"text\":\"$long\"}")"
after="$(msg_count)"
[[ "$code" == 429 ]] && grep -q '"too_long"' "$TMP/body" && ok "429 too_long" || bad "status $code $(cat "$TMP/body")"
[[ "$before" == "$after" ]] && ok "rows unchanged ($after)" || bad "rows $before → $after"

echo "5. student limit robot_code: 0 → 429 daily_limit"
if [[ -n "$SECRET" ]]; then
  admin_patch_student '{"daily_limits":{"robot_code":0}}' >/dev/null
  code="$(chat '{"feature":"robot_code","text":"print(1) 고쳐 줘"}')"
  [[ "$code" == 429 ]] && grep -q '"daily_limit"' "$TMP/body" && ok "429 daily_limit" || bad "status $code $(cat "$TMP/body")"
  admin_patch_student "{\"daily_limits\":$ORIG_LIMITS}" >/dev/null
else
  skip "set SUPABASE_SECRET_KEY"
fi

echo "6. phone number → stored user content has [가림]"
code="$(chat '{"feature":"robot_chat","text":"제 번호는 010-1234-5678 이에요. 센서 값이 안 바뀌어요"}')"
if [[ "$code" == 200 ]]; then
  CID6="$(last_event | pj 'j.get("conversationId")')"
  urow="$(sget "messages?conversation_id=eq.$CID6&role=eq.user&select=content")"
  echo "$urow" | grep -q '\[가림\]' && ! echo "$urow" | grep -q '1234-5678' && ok "masked: $urow" || bad "user row: $urow"
else
  bad "status $code $(head -c 300 "$TMP/body")"
fi

echo "7. cut off with --max-time 2 → assistant row with output_tokens > 0 after 10s"
lastid="$(sget "messages?student_id=eq.$UID_&select=id&order=id.desc&limit=1" | pj 'j[0]["id"] if j else 0')"
chat '{"feature":"robot_code","text":"EV3 라인트레이서를 PID로 만드는 방법을 단계별로 자세히 설명해 줘"}' -N --max-time 2 >/dev/null
sleep 10
arow="$(sget "messages?student_id=eq.$UID_&id=gt.$lastid&role=eq.assistant&select=id,output_tokens,cost_usd")"
python3 -c "import json,sys; j=json.loads(sys.argv[1]); sys.exit(0 if j and j[0]['output_tokens']>0 else 1)" "$arow" \
  && ok "recorded after disconnect: $arow" || bad "assistant row: $arow"

echo "8. invent motive → 200, inventions.ai.motive saved, data/updated_at unchanged"
INV="$(python3 -c 'import uuid; print(uuid.uuid4())')"
motive="$(json_str '지난여름 택배 상자를 두 손으로 들고 현관문을 열려다 상자를 떨어뜨렸다. 할머니처럼 힘이 약한 분은 더 힘들 것 같았다.')"
saved="$(curl -s -X POST "$REST/rpc/save_invention" -H "Authorization: Bearer $STUDENT_TOKEN" \
  -H "apikey: $SUPABASE_PUBLISHABLE_KEY" -H 'Content-Type: application/json' \
  --data-binary "{\"p_id\":\"$INV\",\"p_data\":{\"title\":\"스모크 문고리\",\"motive\":$motive},\"p_title\":\"스모크 문고리\",\"p_expected\":null}")"
before_inv="$(sget "inventions?id=eq.$INV&select=data,updated_at")"
code="$(chat "{\"feature\":\"invent\",\"inventionId\":\"$INV\",\"stepId\":\"motive\"}")"
if [[ "$code" == 200 ]] && last_event | grep -q '"type":"done"'; then
  ok "200 done (save_invention → $saved)"
  sleep 8 # ai is written after output moderation, in the background
  inv="$(sget "inventions?id=eq.$INV&select=ai,data,updated_at")"
  python3 - "$inv" "$before_inv" <<'EOF' && ok "ai.motive saved, data/updated_at unchanged" || bad "invention: $inv"
import json, sys
a = json.loads(sys.argv[1])[0]; b = json.loads(sys.argv[2])[0]
assert (a.get('ai') or {}).get('motive'), 'no ai.motive'
assert a['data'] == b['data'], 'data changed'
assert a['updated_at'] == b['updated_at'], 'updated_at changed'
EOF
else
  bad "status $code $(head -c 300 "$TMP/body")"
fi
echo "   (test invention $INV left in place; delete it from the dashboard if you like)"

echo
echo "passed $PASS, failed $FAIL"
exit "$FAIL"
