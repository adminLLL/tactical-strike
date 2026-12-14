#!/usr/bin/env bash
# ============================================================
# serve.sh — 只启动本地静态 HTTP 服务器（TACTICAL STRIKE）
# 用法: tools/kylin/serve.sh [端口] [绑定地址]
#   端口默认 8080，绑定地址默认 127.0.0.1（只允许本机访问）
#   例: tools/kylin/serve.sh 9000
#       HOST=0.0.0.0 tools/kylin/serve.sh 8080   # 允许局域网其它机器访问
# 说明: 银河麒麟自带 Python 3；file:// 打开受限时，用
#       http://127.0.0.1:端口/index.html 访问即可。
# 停止: Ctrl+C
# ============================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd 2>/dev/null)" || {
  echo "错误：无法定位脚本目录" >&2
  exit 1
}
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PORT="${1:-${PORT:-8080}}"
HOST="${2:-${HOST:-127.0.0.1}}"

case "$PORT" in
  ''|*[!0-9]*)
    echo "错误：端口必须是数字：$PORT" >&2
    exit 2
    ;;
esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  echo "错误：端口必须在 1-65535 之间：$PORT" >&2
  exit 2
fi

if [ ! -f "$ROOT/index.html" ]; then
  echo "错误：找不到 $ROOT/index.html，请在项目的完整目录里运行" >&2
  exit 1
fi

PY=""
if command -v python3 >/dev/null 2>&1; then
  PY="$(command -v python3)"
elif command -v python >/dev/null 2>&1; then
  if python -c 'import sys; raise SystemExit(0 if sys.version_info[0] >= 3 else 1)' >/dev/null 2>&1; then
    PY="$(command -v python)"
  fi
fi

if [ -z "$PY" ]; then
  echo "错误：未找到 python3（或 Python 3）。" >&2
  echo "      银河麒麟/Debian 系可执行：sudo apt install python3" >&2
  echo "      也可以改用其它静态服务器（如 nginx、node 的 http-server）把项目目录提供给浏览器。" >&2
  exit 1
fi

echo "TACTICAL STRIKE 本地服务器"
echo "  根目录: $ROOT"
echo "  访问地址: http://${HOST}:${PORT}/index.html"
echo "  按 Ctrl+C 停止"
echo

cd "$ROOT" || exit 1
exec "$PY" -m http.server "$PORT" --bind "$HOST"
