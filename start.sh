#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

pick_python() {
  for cand in /opt/homebrew/bin/python3 python3 /usr/bin/python3; do
    if command -v "$cand" >/dev/null 2>&1 && "$cand" -c "import ssl" >/dev/null 2>&1; then
      echo "$cand"
      return 0
    fi
  done
  echo "未找到支持 SSL 的 python3 解释器" >&2
  return 1
}

if [ ! -x ".venv/bin/python" ] || ! .venv/bin/python -c "import ssl, fastapi, uvicorn, httpx, yt_dlp" >/dev/null 2>&1; then
  PY_BIN="$(pick_python)"
  echo "正在使用 ${PY_BIN} 初始化虚拟环境..."
  rm -rf .venv
  "$PY_BIN" -m venv .venv
  .venv/bin/pip install --upgrade pip -q
  .venv/bin/pip install -r requirements.txt -q
fi

PORT="${PORT:-8765}"
echo "启动 XSave 本地服务: http://127.0.0.1:${PORT}"
exec .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port "${PORT}"
