#!/bin/sh
# OAuth·OIDC 도우미(oauth.ts) 시험 자료: Keycloak 을 Docker 로 띄우고 합성 렐름(demo, 사용자 alice, 공개 클라이언트 web-app + PKCE S256)으로
# 인가 코드 흐름을 curl 로 끝까지 돌려 discovery·JWKS·콜백 URL·토큰 응답을 keycloak/ 에 남긴다. 필요: Docker, curl, openssl.
# 사용: sh tests/fixtures/oauth/make.sh
set -e
cd "$(dirname "$0")"
OUT=$(pwd)/keycloak
P=toolmini-kc
B=http://localhost:18080
J=$(mktemp -d)
cleanup() { docker rm -f $P >/dev/null 2>&1 || true; rm -rf "$J" 2>/dev/null || :; }
trap cleanup EXIT
cleanup; J=$(mktemp -d)
docker run -d --name $P -p 18080:8080 -e KC_BOOTSTRAP_ADMIN_USERNAME=admin -e KC_BOOTSTRAP_ADMIN_PASSWORD=admin \
  -v "$(pwd)/realm-demo.json":/opt/keycloak/data/import/realm-demo.json:ro quay.io/keycloak/keycloak:26.4 start-dev --import-realm >/dev/null
for i in $(seq 1 90); do curl -sf $B/realms/demo/.well-known/openid-configuration -o "$OUT/discovery.json" && break; sleep 2; done
curl -sf $B/realms/demo/protocol/openid-connect/certs -o "$OUT/jwks.json"

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
VERIFIER=$(openssl rand 32 | b64url)
CHALLENGE=$(printf %s "$VERIFIER" | openssl dgst -sha256 -binary | b64url)
STATE=$(openssl rand 16 | b64url)
NONCE=$(openssl rand 16 | b64url)
AUTH="$B/realms/demo/protocol/openid-connect/auth?response_type=code&client_id=web-app&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fcallback&scope=openid%20profile%20email&state=$STATE&nonce=$NONCE&code_challenge=$CHALLENGE&code_challenge_method=S256"

# 로그인 화면 → 폼 제출 → 302 Location 이 콜백
curl -s -c "$J/c" -b "$J/c" "$AUTH" -o "$J/login.html"
ACTION=$(sed -n 's/.*id="kc-form-login"[^>]*action="\([^"]*\)".*/\1/p' "$J/login.html" | sed 's/&amp;/\&/g')
[ -n "$ACTION" ] || ACTION=$(tr '\n' ' ' < "$J/login.html" | sed -n 's/.*action="\([^"]*login-actions\/authenticate[^"]*\)".*/\1/p' | sed 's/&amp;/\&/g')
CALLBACK=$(curl -s -c "$J/c" -b "$J/c" -o /dev/null -w '%{redirect_url}' --data-urlencode username=alice --data-urlencode password=alice-pass --data-urlencode credentialId= "$ACTION")
CODE=$(printf %s "$CALLBACK" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')

# 토큰 교환 (공개 클라이언트: client_id + code_verifier)
NOW=$(date +%s)
curl -s -X POST "$B/realms/demo/protocol/openid-connect/token" -d grant_type=authorization_code --data-urlencode "code=$CODE" \
  --data-urlencode redirect_uri=http://localhost:3000/callback --data-urlencode client_id=web-app --data-urlencode "code_verifier=$VERIFIER" -o "$OUT/token-response.json"
# 같은 코드를 다시 쓰면 invalid_grant
curl -s -X POST "$B/realms/demo/protocol/openid-connect/token" -d grant_type=authorization_code --data-urlencode "code=$CODE" \
  --data-urlencode redirect_uri=http://localhost:3000/callback --data-urlencode client_id=web-app --data-urlencode "code_verifier=$VERIFIER" -o "$OUT/token-reuse-error.json"
# 로그인 세션 없이 prompt=none → login_required 로 돌아옴
ERRCB=$(curl -s -o /dev/null -w '%{redirect_url}' "$AUTH&prompt=none")
# PKCE 없이 보내면 Keycloak 이 거절 (클라이언트에 S256 필수)
NOPKCE=$(curl -s -o /dev/null -w '%{redirect_url}' "$B/realms/demo/protocol/openid-connect/auth?response_type=code&client_id=web-app&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fcallback&scope=openid&state=$STATE")

cat > "$OUT/flow.json" <<J
{
  "authorizeUrl": "$AUTH",
  "callbackUrl": "$CALLBACK",
  "loginRequiredUrl": "$ERRCB",
  "noPkceUrl": "$NOPKCE",
  "codeVerifier": "$VERIFIER",
  "codeChallenge": "$CHALLENGE",
  "state": "$STATE",
  "nonce": "$NONCE",
  "code": "$CODE",
  "clientId": "web-app",
  "issuer": "$B/realms/demo",
  "now": $NOW
}
J
echo "callback: $CALLBACK" | cut -c1-120
