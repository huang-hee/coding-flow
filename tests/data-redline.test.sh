#!/usr/bin/env bash
#
# data-redline.test.sh — 凭证红线模式的正反例回归
#
# 固化两类真实语料:日常鉴权代码必须放行(防误伤),真凭证必须拦截(防漏报)。
# 覆盖独立扫描器(按文件行)与 PreToolUse guard(按 JSON 工具输入)两条消费路径。
set -u

# shellcheck source=tests/lib.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

SCAN="$ROOT/scripts/data-redline-scan.sh"
GUARD="$ROOT/hooks/data-redline-guard.sh"

scan_line() { # 0 = 放行,非 0 = 拦截
  printf '%s\n' "$1" > "$TMP/sample.txt"
  bash "$SCAN" "$TMP/sample.txt" >/dev/null 2>&1
}

echo "== R1. 日常鉴权代码必须放行(误伤回归) =="
while IFS= read -r sample; do
  [ -n "$sample" ] || continue
  if scan_line "$sample"; then ok "放行 $sample"; else bad "误伤 $sample"; fi
done <<'EOF'
const token = accessToken;
const password = passwordInput;
apiKey: configValue
const secret = undefined;
token: bearerToken
password: formValues.password
const apiKey = process.env.API_KEY;
if (token === undefined) return null;
token: localStorage.getItem('auth_token')
const token = mockToken1;
password: testPassword1
token: user1.accessToken
const secret = crypto.randomBytes(32);
type="password"
const { token, secret } = useAuth();
apiKey: config.API_KEY_V2
EOF

echo "== R2. 真凭证必须拦截(漏报回归) =="
while IFS= read -r sample; do
  [ -n "$sample" ] || continue
  if scan_line "$sample"; then bad "漏报 $sample"; else ok "拦截 $sample"; fi
done <<'EOF'
-----BEGIN RSA PRIVATE KEY-----
sk-abcdefghijklmnopqrstuvwxyz012345
AKIAIOSFODNN7EXAMPLE
ghp_abcdefghijklmnopqrstuvwxyz0123456789
https://admin:S3cretP4ss@internal.example.com/db
password = "Xk9dP2mQ7vLz"
apiKey: 'a1b2c3d4e5f6'
token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"
DB_PASSWORD=Str0ngP4ssw0rd
API_KEY=abc123def456ghi789
SECRET=9f8e7d6c5b4a3210
EOF

echo "== R3. guard 按 JSON 工具输入判定(引号已转义) =="
guard_json() { printf '%s' "$1" | bash "$GUARD" >/dev/null 2>&1; }
if guard_json '{"tool_name":"Write","tool_input":{"file_path":"a.ts","content":"const token = accessToken;"}}'; then
  ok "guard 放行普通鉴权代码"
else
  bad "guard 误伤普通鉴权代码"
fi
if guard_json '{"tool_name":"Write","tool_input":{"file_path":"a.ts","content":"const password = \"Xk9dP2mQ7vLz\";"}}'; then
  bad "guard 漏报 JSON 转义引号内的密码"
else
  ok "guard 拦截 JSON 转义引号内的密码"
fi
if guard_json '{"tool_name":"Bash","tool_input":{"command":"grep -r password src/"}}'; then
  ok "guard 放行含关键词的普通命令"
else
  bad "guard 误伤含关键词的普通命令"
fi

echo "== R4. 扫描器边界 =="
printf -- '-----BEGIN RSA PRIVATE KEY-----\n' > "$TMP/real-secret.txt"
if bash "$SCAN" "$TMP/real-secret.txt" >/dev/null 2>&1; then
  bad "扫描器漏报真实密钥文件"
else
  ok "扫描器拦截真实密钥文件"
fi

finish
