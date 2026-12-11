#!/usr/bin/env bash
# deploy-pitch-coach.sh — deploy the pitch-coach critic to aiguys.tech (Hal's VPS).
# Static index.html -> /var/www/aiguys/pitch-coach/ (web root).
# Node servers + editor/ + wiki/ + key -> /root/pitch-coach/ (OUTSIDE web root).
# nginx proxies /pitch-coach/critique.php -> 127.0.0.1:3200 and /pitch-coach/coach.php -> 3201
# (record: nginx-pitch-coach.conf). Programs: ecosystem.config.js. Folder guide: CONTEXT.md.
set -euo pipefail
R="$(cd "$(dirname "$0")/.." && pwd)"
source "$R/web-static/server.env"
SSHOPT=(-i "$SSH_KEY" -o StrictHostKeyChecking=no -o ConnectTimeout=20)

# Replace a whole folder on the server: upload to <name>.new, then swap, so files
# deleted locally disappear on the server too.
replace_dir() { # local folder, server folder name under /root/pitch-coach
  ssh "${SSHOPT[@]}" "$HOST" "rm -rf /root/pitch-coach/$2.new"
  scp "${SSHOPT[@]}" -r "$1" "$HOST:/root/pitch-coach/$2.new" >/dev/null
  ssh "${SSHOPT[@]}" "$HOST" "cd /root/pitch-coach && rm -rf $2.old && mv $2 $2.old && { mv $2.new $2 || { mv $2.old $2; exit 1; }; } && rm -rf $2.old"
}

echo "== 1. make box dirs =="
ssh "${SSHOPT[@]}" "$HOST" 'mkdir -p /root/pitch-coach/editor /root/pitch-coach/wiki /root/pitch-coach/.secrets /var/www/aiguys/pitch-coach && chmod 700 /root/pitch-coach/.secrets && echo "   dirs ok"'

echo "== 2. deploy servers, editor, wiki (outside web root) =="
scp "${SSHOPT[@]}" "$R/web-static/critique-server.js" "$HOST:/root/pitch-coach/critique-server.js" >/dev/null
scp "${SSHOPT[@]}" "$R/web-static/rate-limit.js" "$HOST:/root/pitch-coach/rate-limit.js" >/dev/null
scp "${SSHOPT[@]}" "$R/web-static/coach-server.js" "$HOST:/root/pitch-coach/coach-server.js" >/dev/null
scp "${SSHOPT[@]}" "$R/web-static/ecosystem.config.js" "$HOST:/root/pitch-coach/ecosystem.config.js" >/dev/null
replace_dir "$R/editor" editor
replace_dir "$R/web-static/wiki" wiki
echo "   servers + editor + wiki copied"

echo "== 3. deploy static index.html (web root) =="
scp "${SSHOPT[@]}" "$R/web-static/index.html" "$HOST:/var/www/aiguys/pitch-coach/index.html" >/dev/null
ssh "${SSHOPT[@]}" "$HOST" 'chown -R www-data:www-data /var/www/aiguys/pitch-coach && chmod 644 /var/www/aiguys/pitch-coach/index.html && echo "   static deployed"'

echo "== 4. start or reload both servers (review + coach), keep them across reboots =="
ssh "${SSHOPT[@]}" "$HOST" 'cd /root/pitch-coach && pm2 startOrReload ecosystem.config.js --update-env >/dev/null && pm2 save >/dev/null && echo "   both servers running"'

echo "== 5. live check (free) =="
"$R/web-static/check-live.sh"

echo "== DONE (key + nginx are set by hand on the server; see CONTEXT.md) =="
