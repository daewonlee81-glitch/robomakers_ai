#!/usr/bin/env bash
# Live smoke test for the `admin` Edge Function (Task 6).
#
# Required env:
#   SUPABASE_URL              e.g. https://doxvjjdfxgkwyxxrenml.supabase.co
#   SUPABASE_PUBLISHABLE_KEY  sb_publishable_...
#   TEACHER_TOKEN             access token of the teacher account (students.role = 'teacher')
#   STUDENT_TOKEN             access token of any student account
#
# Creates two students SMK<random>-1 / -2 (left in place, suspended at the end; their codes are
# printed). Needs: bash, curl, python3. Exit code = number of failed checks.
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

echo "5. reset_pin → new PIN; old token rejected by chat; old PIN fails, new PIN works"
code="$(admin "$TEACHER_TOKEN" "{\"action\":\"reset_pin\",\"student_id\":\"$SID\"}")"
NEWPIN="$(pj 'j.get("pin","")' < "$TMP/body" 2>/dev/null)"
[[ "$code" == 200 && "$NEWPIN" =~ ^[0-9]{6}$ ]] && ok "new PIN" || bad "status $code $(cat "$TMP/body")"
chat_code="$(curl -s -o "$TMP/chat" -w '%{http_code}' -X POST "$FN/chat" \
  -H "Authorization: Bearer $OLD_TOKEN" -H "apikey: $SUPABASE_PUBLISHABLE_KEY" \
  -H 'Content-Type: application/json' --data-binary '{"feature":"robot_chat","text":"안녕"}')"
[[ "$chat_code" == 401 || "$chat_code" == 403 ]] && ok "old token → chat $chat_code" || bad "old token → chat $chat_code $(cat "$TMP/chat")"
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

echo "7. clean-up: suspend both test students"
for c in "$C1" "$C2"; do
  code="$(login "$c" "$([[ "$c" == "$C1" ]] && echo "$NEWPIN" || echo "$PIN2")")"
  id="$(pj 'j["user"]["id"]' < "$TMP/login" 2>/dev/null)"
  [[ -n "$id" ]] && admin "$TEACHER_TOKEN" "{\"action\":\"set_active\",\"student_id\":\"$id\",\"active\":false}" >/dev/null
done
echo "   (accounts $C1 / $C2 left suspended; delete them in the dashboard if you like)"

echo
echo "passed $PASS, failed $FAIL"
exit "$FAIL"
