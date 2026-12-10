#!/usr/bin/env bash
# Live smoke test for the `admin` Edge Function (Task 6).
#
# Required env:
#   SUPABASE_URL              e.g. https://doxvjjdfxgkwyxxrenml.supabase.co
#   SUPABASE_PUBLISHABLE_KEY  sb_publishable_...
#   TEACHER_TOKEN             access token of the teacher account (students.role = 'teacher')
#   STUDENT_TOKEN             access token of any student account
#
# Creates two students SMK<random>-1 / -2 and deletes them again at the end (delete_student).
# Makes no Claude call (chat requests are refused before the model: too long / auth).
# Needs: bash, curl, python3. Exit code = number of failed checks.
set -uo pipefail

: "${SUPABASE_URL:?set SUPABASE_URL}"
: "${SUPABASE_PUBLISHABLE_KEY:?set SUPABASE_PUBLISHABLE_KEY}"
: "${TEACHER_TOKEN:?set TEACHER_TOKEN}"
: "${STUDENT_TOKEN:?set STUDENT_TOKEN}"

FN="$SUPABASE_URL/functions/v1"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PASS=0
FAIL=0
ok() { echo "  PASS: $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL: $*"; FAIL=$((FAIL + 1)); }
pj() { python3 -c "import json,sys; j=json.load(sys.stdin); print($1)"; }

# admin <token> <json-body> → writes $TMP/body, echoes HTTP status
admin() {
  curl -s -o "$TMP/body" -w '%{http_code}' -X POST "$FN/admin" \
    -H "Authorization: Bearer $1" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
    -H 'Content-Type: application/json' --data-binary "$2"
}
# login <code> <pin> → writes $TMP/login, echoes HTTP status
login() {
  local email
  email="$(echo "$1" | tr '[:upper:]' '[:lower:]')@students.robomakers.co.kr"
  curl -s -o "$TMP/login" -w '%{http_code}' -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" \
    -H "apikey: $SUPABASE_PUBLISHABLE_KEY" -H 'Content-Type: application/json' \
    --data-binary "{\"email\":\"$email\",\"password\":\"$2\"}"
}

SUFFIX="$(python3 -c 'import secrets; print(secrets.token_hex(3).upper())')"
C1="SMK$SUFFIX-1"
C2="SMK$SUFFIX-2"
echo "test codes: $C1 $C2"

echo "1. student token → 403 forbidden"
code="$(admin "$STUDENT_TOKEN" '{"action":"set_active","student_id":"00000000-0000-4000-8000-000000000000","active":true}')"
[[ "$code" == 403 ]] && grep -q '"forbidden"' "$TMP/body" && ok "403 forbidden" || bad "status $code $(cat "$TMP/body")"

echo "2. create_students (2) → 2 six-digit PINs"
code="$(admin "$TEACHER_TOKEN" "{\"action\":\"create_students\",\"rows\":[
  {\"code\":\"$(echo "$C1" | tr '[:upper:]' '[:lower:]')\",\"nickname\":\"스모크1\",\"class_name\":\"스모크반\",\"grade_group\":\"elem\"},
  {\"code\":\"$C2\",\"nickname\":\"스모크2\",\"class_name\":\"스모크반\",\"grade_group\":\"middle\"}]}")"
PIN1="$(pj 'j[0].get("pin","")' < "$TMP/body" 2>/dev/null)"
PIN2="$(pj 'j[1].get("pin","")' < "$TMP/body" 2>/dev/null)"
if [[ "$code" == 200 && "$PIN1" =~ ^[0-9]{6}$ && "$PIN2" =~ ^[0-9]{6}$ ]]; then
  ok "PINs issued for $C1, $C2"
else
  bad "status $code $(cat "$TMP/body")"
fi

echo "3. same code again → exists"
code="$(admin "$TEACHER_TOKEN" "{\"action\":\"create_students\",\"rows\":[{\"code\":\"$C1\",\"nickname\":\"x\",\"grade_group\":\"elem\"}]}")"
[[ "$code" == 200 ]] && grep -q '"exists"' "$TMP/body" && ok "exists" || bad "status $code $(cat "$TMP/body")"

echo "4. login with $C1 + PIN → access token"
code="$(login "$C1" "$PIN1")"
OLD_TOKEN="$(pj 'j.get("access_token","")' < "$TMP/login" 2>/dev/null)"
SID="$(pj 'j["user"]["id"]' < "$TMP/login" 2>/dev/null)"
[[ "$code" == 200 && -n "$OLD_TOKEN" && -n "$SID" ]] && ok "logged in ($SID)" || bad "status $code $(cat "$TMP/login")"

# chat with $OLD_TOKEN and a 12,001-character text: a valid, consented token gets 429 too_long
# (or outside_hours) before any model call; a revoked one gets 401 auth
LONG_BODY="$(python3 -c 'import json; print(json.dumps({"feature":"robot_chat","text":"a"*12001}))')"
chat_old() {
  curl -s -o "$TMP/chat" -w '%{http_code}' -X POST "$FN/chat" \
    -H "Authorization: Bearer $OLD_TOKEN" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
    -H 'Content-Type: application/json' --data-binary "$LONG_BODY"
}
# save_invention with $OLD_TOKEN → writes $TMP/save, echoes HTTP status
save_old() {
  local inv
  inv="$(python3 -c 'import uuid; print(uuid.uuid4())')"
  curl -s -o "$TMP/save" -w '%{http_code}' -X POST "$SUPABASE_URL/rest/v1/rpc/save_invention" \
    -H "Authorization: Bearer $OLD_TOKEN" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" -H 'Content-Type: application/json' \
    --data-binary "{\"p_id\":\"$inv\",\"p_data\":{},\"p_title\":\"smoke\",\"p_expected\":null}"
}

echo "4b. set_consent → the old token works before the reset (chat not 401, save_invention 200)"
TODAY="$(python3 -c 'import datetime; print((datetime.datetime.utcnow()+datetime.timedelta(hours=9)).date())')"
code="$(admin "$TEACHER_TOKEN" "{\"action\":\"set_consent\",\"student_id\":\"$SID\",\"consent_on\":\"$TODAY\"}")"
[[ "$code" == 200 ]] && ok "consent set ($TODAY)" || bad "set_consent status $code $(cat "$TMP/body")"
chat_code="$(chat_old)"
[[ "$chat_code" != 401 && "$chat_code" != 403 ]] && ok "old token before reset → chat $chat_code" || bad "before reset → chat $chat_code $(cat "$TMP/chat")"
code="$(save_old)"
[[ "$code" == 200 ]] && ok "old token before reset → save_invention 200" || bad "save_invention status $code $(cat "$TMP/save")"

echo "5. reset_pin → new PIN; old token refused by chat (401 auth) and PostgREST (not_active); old PIN fails, new PIN works"
code="$(admin "$TEACHER_TOKEN" "{\"action\":\"reset_pin\",\"student_id\":\"$SID\"}")"
NEWPIN="$(pj 'j.get("pin","")' < "$TMP/body" 2>/dev/null)"
[[ "$code" == 200 && "$NEWPIN" =~ ^[0-9]{6}$ ]] && ! grep -q '"warning"' "$TMP/body" && ok "new PIN" || bad "status $code $(cat "$TMP/body")"
chat_code="$(chat_old)"
[[ "$chat_code" == 401 ]] && grep -q '"error":"auth"' "$TMP/chat" && ok "old token → chat 401 auth" || bad "old token → chat $chat_code $(cat "$TMP/chat")"
code="$(save_old)"
[[ "$code" != 200 ]] && grep -q 'not_active' "$TMP/save" && ok "old token → save_invention $code not_active" || bad "old token → save_invention $code $(cat "$TMP/save")"
if [[ "$NEWPIN" != "$PIN1" ]]; then
  code="$(login "$C1" "$PIN1")"
  [[ "$code" == 400 ]] && ok "old PIN refused" || bad "old PIN login status $code"
fi
code="$(login "$C1" "$NEWPIN")"
[[ "$code" == 200 ]] && ok "new PIN logs in" || bad "new PIN login status $code $(cat "$TMP/login")"

echo "6. validation: bad grade → invalid; bad date → 400"
code="$(admin "$TEACHER_TOKEN" '{"action":"create_students","rows":[{"code":"SMK-BAD","grade_group":"college"}]}')"
[[ "$code" == 200 ]] && grep -q '"invalid"' "$TMP/body" && ok "invalid" || bad "status $code $(cat "$TMP/body")"
code="$(admin "$TEACHER_TOKEN" "{\"action\":\"set_consent\",\"student_id\":\"$SID\",\"consent_on\":\"2026-02-30\"}")"
[[ "$code" == 400 ]] && ok "400 bad date" || bad "status $code $(cat "$TMP/body")"

echo "7. clean-up: delete_student for both test students; their login fails afterwards"
for c in "$C1" "$C2"; do
  pin="$([[ "$c" == "$C1" ]] && echo "$NEWPIN" || echo "$PIN2")"
  login "$c" "$pin" >/dev/null
  id="$(pj 'j["user"]["id"]' < "$TMP/login" 2>/dev/null)"
  if [[ -z "$id" ]]; then bad "cannot log in $c to find its id: $(cat "$TMP/login")"; continue; fi
  code="$(admin "$TEACHER_TOKEN" "{\"action\":\"delete_student\",\"student_id\":\"$id\"}")"
  [[ "$code" == 200 ]] && ok "deleted $c" || bad "delete $c status $code $(cat "$TMP/body")"
  code="$(login "$c" "$pin")"
  [[ "$code" == 400 ]] && ok "$c can no longer log in" || bad "$c login after delete: $code"
done

echo
echo "passed $PASS, failed $FAIL"
exit "$FAIL"
