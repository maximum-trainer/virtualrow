#!/usr/bin/env bash
# FORK TEST SERVER ONLY — one-time Cloudflare setup on the fork owner's account.
# Needs `npx wrangler login` first (run from workers/api). Idempotent: skips what exists.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(dirname "$here")"
# shellcheck source=/dev/null
source "$here/test.env"
cd "$root/workers/api"
[ -d node_modules ] || npm ci --no-audit --no-fund
wr() { npx --no-install wrangler "$@"; }

echo "== D1 database virtualrow-test"
if ! grep -q 'REPLACE_ME' "$here/wrangler.api.toml"; then
  echo "already configured"
else
  id="$(wr d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const db=JSON.parse(s).find(d=>d.name==="virtualrow-test");process.stdout.write(db?db.uuid:"")})')"
  if [ -z "$id" ]; then
    wr d1 create virtualrow-test >/dev/null
    id="$(wr d1 list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).find(d=>d.name==="virtualrow-test").uuid))')"
  fi
  sed -i "s/REPLACE_ME_setup_sh_fills_this/$id/" "$here/wrangler.api.toml"
  echo "database_id = $id (commit fork-test/wrangler.api.toml)"
fi

echo "== Worker: migrate, first deploy, secrets"
wr d1 migrations apply virtualrow-test --remote -c "$here/wrangler.api.toml"
out="$(wr deploy -c "$here/wrangler.api.toml" --var "ALLOWED_ORIGINS:http://localhost:5180" 2>&1 | tee /dev/stderr)"
url="$(grep -oE 'https://virtualrow-api-test\.[a-z0-9-]+\.workers\.dev' <<<"$out" | head -1)"
if [ -n "$url" ]; then
  web="${url/virtualrow-api-test./virtualrow-test.}"
  sed -i "s#^TEST_API_URL=.*#TEST_API_URL=$url#; s#^TEST_WEB_URL=.*#TEST_WEB_URL=$web#" "$here/test.env"
  echo "TEST_API_URL=$url TEST_WEB_URL=$web (commit fork-test/test.env)"
fi
existing="$(wr secret list -c "$here/wrangler.api.toml" 2>/dev/null || true)"
for s in TOKEN_ENCRYPTION_KEY PRESENCE_ID_KEY; do
  grep -q "\"$s\"" <<<"$existing" || openssl rand -base64 32 | wr secret put "$s" -c "$here/wrangler.api.toml"
done
echo "Setup done. Next: fork-test/deploy.sh (redeploys the API with the right ALLOWED_ORIGINS)"
