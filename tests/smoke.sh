#!/data/data/com.termux/files/usr/bin/bash
# SYNTH.TASKER GEN — smoke test with a fake Gemini CLI (no real Gemini call, no network).
# Covers: setup → token requirement → generate (fake returns Tasker XML) →
#   save confirm-gate → save writes .tsk.xml into a TEMP import folder (never /sdcard) →
#   outputs lists it → status.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER="$HERE/src/server.js"
TMP="$(mktemp -d "${TMPDIR:-$HOME/.cache}/tgen-smoke.XXXXXX")"
OUT="$TMP/out"                      # stand-in import folder — NEVER /sdcard in tests
export SYNTH_TASKER_GEN_CONFIG_DIR="$TMP/config"
export SYNTH_TASKER_GEN_DATA_DIR="$TMP/data"
PORT=$(node -e "const n=require('net');const s=n.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>console.log(p))})"); FAIL=0
pass(){ echo "  ✓ $*"; }; fail(){ echo "  ✗ $*"; FAIL=1; }
wait_port(){ for i in $(seq 1 30); do curl -s -m1 "http://127.0.0.1:$1/api/v1/health" >/dev/null 2>&1 && return 0; node -e "setTimeout(function(){},300)" 2>/dev/null; done; return 1; }

# create fake Gemini CLI: ignores the prompt, returns a valid Tasker task as stream-json. No network.
NODE="$(command -v node)"
mkdir -p "$TMP/bin"
cat > "$TMP/bin/gemini" <<EOF
#!$NODE
var xml = '<TaskerData sr="" dvi="1" tv="6.3.13">\n' +
  '  <Task sr="task1">\n' +
  '    <nme>Demo Flash</nme>\n' +
  '    <Action sr="act0" ve="7">\n' +
  '      <code>548</code>\n' +
  '      <Str sr="arg0" ve="3">Hello from SYNTH</Str>\n' +
  '      <Int sr="arg1" val="0"/>\n' +
  '    </Action>\n' +
  '  </Task>\n' +
  '</TaskerData>';
process.stdout.write(JSON.stringify({type:'init',model:'fake-model'})+'\n');
process.stdout.write(JSON.stringify({type:'message',role:'assistant',content:xml})+'\n');
process.stdout.write(JSON.stringify({type:'result',status:'success',stats:{tokens:1}})+'\n');
process.exit(0);
EOF
chmod +x "$TMP/bin/gemini"
export PATH="$TMP/bin:$PATH"

echo "== TASKER GEN Smoke =="; echo "tmp: $TMP"
SYNTH_TASKER_GEN_PORT=$PORT setsid nohup node "$SERVER" >"$TMP/s1.log" 2>&1 < /dev/null & SRV=$!
wait_port "$PORT" || { fail "Start"; cat "$TMP/s1.log"; kill $SRV 2>/dev/null; exit 1; }
curl -s "http://127.0.0.1:$PORT/api/v1/health" | grep -q '"setup":true' && pass "Setup mode" || fail "setup flag"

R=$(curl -s -X POST "http://127.0.0.1:$PORT/api/v1/setup" -H 'Content-Type: application/json' -d "{\"port\":$PORT,\"binary\":\"gemini\",\"model\":\"\",\"timeoutMs\":30000,\"importDir\":\"$OUT\"}")
TOKEN=$(echo "$R" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).token)}catch(e){console.log('')}})")
[ -n "$TOKEN" ] && pass "Setup token" || fail "no token"

kill $SRV 2>/dev/null; node -e "setTimeout(function(){},500)" 2>/dev/null
SYNTH_TASKER_GEN_PORT=$PORT PATH="$TMP/bin:$PATH" setsid nohup node "$SERVER" >"$TMP/s2.log" 2>&1 < /dev/null & SRV=$!
wait_port "$PORT" || { fail "restart"; cat "$TMP/s2.log"; kill $SRV 2>/dev/null; exit 1; }
curl -s "http://127.0.0.1:$PORT/api/v1/health" | grep -q '"setup":false' && pass "Normal operation" || fail "not normal"

# generate without token → 401
C=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/api/v1/generate" -H 'Content-Type: application/json' -d '{"description":"flash hello","name":"Demo Flash"}')
[ "$C" = "401" ] && pass "generate without token → 401" || fail "generate token gate = $C"

# generate with token → ok + Tasker XML (from fake CLI, no network)
G=$(curl -s -X POST "http://127.0.0.1:$PORT/api/v1/generate" -H "X-Synth-Token: $TOKEN" -H 'Content-Type: application/json' -d '{"description":"flash a hello message","name":"Demo Flash"}')
echo "$G" | grep -q '"ok":true' && echo "$G" | grep -q '<Task' && pass "generate returns Tasker XML (fake)" || fail "generate: $(echo "$G" | head -c 200)"

# save without confirm → 400 (no file written)
SC=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$PORT/api/v1/save" -H "X-Synth-Token: $TOKEN" -H 'Content-Type: application/json' -d '{"name":"Demo Flash","xml":"<TaskerData><Task><nme>x</nme></Task></TaskerData>"}')
[ "$SC" = "400" ] && pass "save without confirm → 400" || fail "confirm gate = $SC"

# build save body from the generated XML, then save with confirm:true
echo "$G" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);require('fs').writeFileSync('$TMP/save.json',JSON.stringify({name:j.name,xml:j.xml,confirm:true}))})"
S=$(curl -s -X POST "http://127.0.0.1:$PORT/api/v1/save" -H "X-Synth-Token: $TOKEN" -H 'Content-Type: application/json' --data-binary @"$TMP/save.json")
echo "$S" | grep -q '"ok":true' && pass "save with confirm writes file" || fail "save: $(echo "$S" | head -c 200)"

# the file actually exists in the temp import folder (never /sdcard)
ls "$OUT"/*.tsk.xml >/dev/null 2>&1 && pass "file present in import folder (temp)" || fail "no .tsk.xml written"

# outputs lists it
curl -s "http://127.0.0.1:$PORT/api/v1/outputs" | grep -q '.tsk.xml' && pass "outputs lists saved task" || fail "outputs"

curl -s "http://127.0.0.1:$PORT/api/v1/status" | grep -q '"queue"' && pass "/api/v1/status ok" || fail "status"

kill $SRV 2>/dev/null; rm -rf "$TMP"
echo "========================"
[ "$FAIL" = 0 ] && { echo "ALL TESTS PASSED"; exit 0; } || { echo "FAILED"; exit 1; }
