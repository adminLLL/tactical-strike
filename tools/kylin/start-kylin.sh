#!/usr/bin/env bash
# ============================================================
# start-kylin.sh — TACTICAL STRIKE 银河麒麟（国产 Linux 桌面）启动脚本
# ------------------------------------------------------------
# 功能:
#   1) 检测可用浏览器（chromium/chromium-browser/google-chrome/
#      kylin-browser/firefox 等），可用 --browser 指定；
#   2) 默认以 file:// 直接打开（与双击 index.html 等价，零依赖）；
#      也支持 --serve 先用 python3 -m http.server 起本地静态服务器
#      （file:// 被浏览器策略限制时的兜底，端口默认 8080）；
#      auto 模式下 file:// 启动失败（浏览器非 0 退出）会自动回退到 HTTP；
#   3) 给 Chromium 系浏览器带上 WebGL/硬件加速相关启动参数；
#      Firefox 使用临时 profile 写入 WebGL 首选项；
#   4) 打印系统/桌面/GPU/驱动诊断信息（含是否检测到硬件加速相关参数）。
# 用法:
#   tools/kylin/start-kylin.sh [--serve|--file] [--port N] [--browser 路径] [--help]
# 环境变量:
#   KYLIN_EXTRA_FLAGS="..."   追加给 Chromium 系浏览器的启动参数
#   KYLIN_SKIP_FORCE_WEBGL=1  Firefox 不强制开启 WebGL（只用默认设置）
# 提示:
#   从 Windows 复制过来后如提示 Permission denied：
#     chmod +x tools/kylin/start-kylin.sh tools/kylin/serve.sh
#   Kylin 基于 Debian/Ubuntu，使用标准 bash 语法。
# ============================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd 2>/dev/null)" || {
  echo "错误：无法定位脚本目录" >&2
  exit 1
}
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PORT="${PORT:-8080}"
MODE="auto"            # auto | file | serve
BROWSER_ARG=""
SERVER_PID=""
FF_PROFILE=""
SERVER_LOG=""

usage() {
  cat <<'EOF'
TACTICAL STRIKE — 银河麒麟启动脚本

用法:
  tools/kylin/start-kylin.sh [选项]

选项:
  --file            只用 file:// 打开 index.html（默认行为，但失败不自动回退）
  --serve           先启动本地 HTTP 服务器（python3 -m http.server），再用浏览器打开
  --port, -p N      本地服务器端口，默认 8080（仅 --serve / auto 回退时使用）
  --browser PATH    指定浏览器可执行文件
  -h, --help        显示本帮助

默认（auto）: 先尝试 file://；若浏览器进程以非 0 退出，自动改用本地 HTTP 服务器重试。
环境变量:
  KYLIN_EXTRA_FLAGS        追加给 Chromium 系浏览器的参数（空格分隔）
  KYLIN_SKIP_FORCE_WEBGL=1 Firefox 不强制启用 WebGL（仅用默认设置）
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --file) MODE="file"; shift ;;
    --serve|--http) MODE="serve"; shift ;;
    --port|-p)
      if [ $# -lt 2 ]; then echo "错误：--port 需要一个端口号" >&2; exit 2; fi
      PORT="$2"; shift 2 ;;
    --browser)
      if [ $# -lt 2 ]; then echo "错误：--browser 需要一个可执行文件路径" >&2; exit 2; fi
      BROWSER_ARG="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数: $1" >&2; usage >&2; exit 2 ;;
  esac
done

case "$PORT" in
  ''|*[!0-9]*) echo "错误：端口必须是数字：$PORT" >&2; exit 2 ;;
esac
if [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
  echo "错误：端口必须在 1-65535 之间：$PORT" >&2
  exit 2
fi

if [ ! -f "$ROOT/index.html" ]; then
  echo "错误：找不到 $ROOT/index.html，请在项目的完整目录里运行" >&2
  exit 1
fi

# ---------------- 临时文件清理 ----------------
cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
  if [ -n "$FF_PROFILE" ] && [ -d "$FF_PROFILE" ]; then
    rm -rf "$FF_PROFILE" 2>/dev/null || true
  fi
  FF_PROFILE=""
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

# ---------------- 浏览器检测 ----------------
BROWSER=""
FAMILY="generic"   # chromium | firefox | generic

classify() {
  local base
  base="$(basename "$1" | tr 'A-Z' 'a-z')"
  case "$base" in
    *firefox*|*iceweasel*) echo "firefox" ;;
    *chrome*|*chromium*|*kylin-browser*|*kylinbrowser*|*deepin-browser*|*browser*) echo "chromium" ;;
    *) echo "generic" ;;
  esac
}

resolve_browser() {
  if [ -n "$BROWSER_ARG" ]; then
    if [ -x "$BROWSER_ARG" ]; then
      BROWSER="$BROWSER_ARG"
    elif command -v "$BROWSER_ARG" >/dev/null 2>&1; then
      BROWSER="$(command -v "$BROWSER_ARG")"
    else
      echo "错误：指定的浏览器不可执行：$BROWSER_ARG" >&2
      return 1
    fi
    FAMILY="$(classify "$BROWSER")"
    return 0
  fi

  local candidates=(chromium chromium-browser google-chrome google-chrome-stable
    kylin-browser kylinbrowser deepin-browser qaxbrowser microsoft-edge firefox firefox-esr)
  local c path
  for c in "${candidates[@]}"; do
    if command -v "$c" >/dev/null 2>&1; then
      path="$(command -v "$c")"
      BROWSER="$path"
      FAMILY="$(classify "$path")"
      return 0
    fi
  done
  if [ -n "${KYLIN_BROWSER:-}" ] && [ -x "${KYLIN_BROWSER:-}" ]; then
    BROWSER="$KYLIN_BROWSER"
    FAMILY="$(classify "$BROWSER")"
    return 0
  fi
  return 1
}

# ---------------- 诊断信息 ----------------
print_diagnostics() {
  echo "============================================================"
  echo " TACTICAL STRIKE · 银河麒麟启动诊断"
  echo "============================================================"
  echo "项目目录   : $ROOT"
  echo "系统内核   : $(uname -srm 2>/dev/null || echo 未知)"
  echo "CPU 架构   : $(uname -m 2>/dev/null || echo 未知)"
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    ( . /etc/os-release 2>/dev/null; echo "发行版     : ${PRETTY_NAME:-${NAME:-未知}}" )
  else
    echo "发行版     : 未知（/etc/os-release 不存在）"
  fi
  echo "桌面会话   : XDG_CURRENT_DESKTOP=${XDG_CURRENT_DESKTOP:-未设置}  XDG_SESSION_TYPE=${XDG_SESSION_TYPE:-未设置}"
  echo "显示服务   : DISPLAY=${DISPLAY:-未设置}  WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-未设置}"
  echo "浏览器     : ${BROWSER:-未找到}  [类型: $FAMILY]"
  if [ -n "$BROWSER" ]; then
    local bver
    if command -v timeout >/dev/null 2>&1; then
      bver="$(timeout 3 "$BROWSER" --version 2>/dev/null | head -n 1)"
    else
      bver="$("$BROWSER" --version 2>/dev/null | head -n 1)"
    fi
    [ -n "$bver" ] && echo "浏览器版本 : $bver"
  fi

  # 启动参数（Chromium 系）
  if [ "$FAMILY" = "chromium" ]; then
    echo "WebGL 启动参数 : ${FLAGS[*]:-（无）}"
    local hw_count=0 f
    for f in "${FLAGS[@]:-}"; do
      case "$f" in
        --enable-webgl|--ignore-gpu-blocklist|--enable-gpu-rasterization|--use-gl=*|--use-angle=*|--enable-webgl-draft-extensions)
          hw_count=$((hw_count + 1)) ;;
      esac
    done
    if [ "$hw_count" -gt 0 ]; then
      echo "硬件加速参数   : 已检测到 $hw_count 项（--enable-webgl / --ignore-gpu-blocklist 等）"
    else
      echo "硬件加速参数   : 未检测到（将按浏览器默认设置运行）"
    fi
    echo "提示           : 打开浏览器后访问 about:gpu 可查看 WebGL / 硬件加速实际状态"
  elif [ "$FAMILY" = "firefox" ]; then
    echo "Firefox WebGL 首选项 : 已通过临时 profile 的 user.js 设置（webgl.disabled=false 等）"
    echo "提示                 : 打开浏览器后访问 about:support 可查看 WebGL 与图形加速状态"
  else
    echo "WebGL 启动参数 : 未识别浏览器类型，按默认参数启动"
    echo "提示           : 请在浏览器设置/诊断页确认 WebGL 是否开启"
  fi

  # GPU / 驱动
  local lspci_bin
  lspci_bin="$(command -v lspci 2>/dev/null || true)"
  if [ -n "$lspci_bin" ]; then
    local gpu
    gpu="$("$lspci_bin" 2>/dev/null | grep -Ei 'vga|3d controller|display controller' | head -n 4)"
    if [ -n "$gpu" ]; then
      echo "显卡设备       :"
      echo "$gpu" | sed 's/^/                 /'
    else
      echo "显卡设备       : lspci 未列出显示设备"
    fi
  else
    echo "显卡设备       : 未安装 lspci（可安装 pciutils 查看）"
  fi

  local glxinfo_bin glx=''
  glxinfo_bin="$(command -v glxinfo 2>/dev/null || true)"
  if [ -n "$glxinfo_bin" ]; then
    if command -v timeout >/dev/null 2>&1; then
      glx="$(timeout 3 "$glxinfo_bin" -B 2>/dev/null || true)"
    else
      glx="$("$glxinfo_bin" -B 2>/dev/null || true)"
    fi
    if [ -n "$glx" ]; then
      echo "GL 渲染器      :"
      echo "$glx" | grep -Ei 'OpenGL renderer|OpenGL version|direct rendering' | head -n 4 | sed 's/^/                 /'
      if echo "$glx" | grep -Eqi 'llvmpipe|softpipe|swiftshader'; then
        echo "⚠️ 检测到软件渲染（llvmpipe/softpipe）。游戏会自动建议 low 画质；"
        echo "   若机器有可用的 GPU 驱动，请安装厂商/Mesa 硬件驱动并开启硬件加速。"
      fi
    fi
  else
    echo "GL 渲染器      : 未安装 glxinfo（可执行 sudo apt install mesa-utils 查看）"
  fi

  # 关键依赖
  if command -v python3 >/dev/null 2>&1; then
    echo "python3        : $(command -v python3)（可用于本地 HTTP 回退）"
  else
    echo "python3        : 未找到（--serve 回退不可用，可执行 sudo apt install python3）"
  fi
  if [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; then
    echo "⚠️ 未检测到图形会话（DISPLAY/WAYLAND_DISPLAY 均为空），浏览器窗口可能无法显示。"
  fi
  echo "============================================================"
  echo
}

# ---------------- 启动参数 ----------------
FLAGS=()
if [ "$FAMILY" = "chromium" ]; then
  # 谨慎选择：只加 WebGL 相关、不会改变安全模型/沙箱的参数
  FLAGS=(--enable-webgl --ignore-gpu-blocklist --enable-webgl-draft-extensions --enable-unsafe-swiftshader)
  if [ -n "${KYLIN_EXTRA_FLAGS:-}" ]; then
    # 故意使用未加引号的展开以按空格切分（用户环境变量）
    # shellcheck disable=SC2206
    EXTRA_FLAGS=(${KYLIN_EXTRA_FLAGS})
    FLAGS+=("${EXTRA_FLAGS[@]}")
  fi
fi

# ---------------- Firefox 临时 profile ----------------
prepare_firefox_profile() {
  if [ -n "$FF_PROFILE" ]; then return 0; fi
  FF_PROFILE="${TMPDIR:-/tmp}/tactical-strike-firefox.$$"
  mkdir -p "$FF_PROFILE" || { FF_PROFILE=""; return 1; }
  {
    echo 'user_pref("webgl.disabled", false);'
    echo 'user_pref("webgl.force-enabled", true);'
    if [ "${KYLIN_SKIP_FORCE_WEBGL:-0}" != "1" ]; then
      echo 'user_pref("layers.acceleration.force-enabled", true);'
      echo 'user_pref("gfx.webrender.all", true);'
    fi
  } >"$FF_PROFILE/user.js"
  return 0
}

# ---------------- 启动浏览器 ----------------
# run_browser <url>  （前台运行，返回浏览器退出码）
run_browser() {
  local url="$1"
  case "$FAMILY" in
    chromium)
      "$BROWSER" "${FLAGS[@]}" "$url"
      ;;
    firefox)
      if prepare_firefox_profile; then
        "$BROWSER" -no-remote -profile "$FF_PROFILE" "$url"
      else
        "$BROWSER" "$url"
      fi
      ;;
    *)
      "$BROWSER" "$url"
      ;;
  esac
}

# to_file_url <路径>
to_file_url() {
  local p="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import pathlib,sys; print(pathlib.Path(sys.argv[1]).resolve().as_uri())' "$p" 2>/dev/null && return 0
  fi
  printf 'file://%s\n' "$p"
}

# ---------------- 本地 HTTP 服务器 ----------------
start_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then return 0; fi

  local py=""
  if command -v python3 >/dev/null 2>&1; then
    py="$(command -v python3)"
  elif command -v python >/dev/null 2>&1; then
    if python -c 'import sys; raise SystemExit(0 if sys.version_info[0] >= 3 else 1)' >/dev/null 2>&1; then
      py="$(command -v python)"
    fi
  fi
  if [ -z "$py" ]; then
    echo "错误：未找到 python3，无法启动本地 HTTP 服务器回退。" >&2
    echo "      请执行 sudo apt install python3 后重试，或检查浏览器 file:// 权限设置。" >&2
    return 1
  fi

  SERVER_LOG="${TMPDIR:-/tmp}/tactical-strike-http.$$.log"
  (
    cd "$ROOT" || exit 1
    exec "$py" -m http.server "$PORT" --bind 127.0.0.1
  ) >"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  sleep 0.6
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "错误：本地 HTTP 服务器启动失败（端口 $PORT 可能已被占用）。日志：" >&2
    cat "$SERVER_LOG" >&2 2>/dev/null || true
    SERVER_PID=""
    return 1
  fi
  echo "本地静态服务器已启动: http://127.0.0.1:${PORT}/index.html"
  echo "  服务器日志: $SERVER_LOG"
  return 0
}

# 用 HTTP 方式启动：服务器已启动后调用。返回 0 表示正常结束/交由已有实例
launch_http() {
  local url="http://127.0.0.1:${PORT}/index.html"
  echo "启动 URL: $url"
  run_browser "$url" &
  local pid=$!
  sleep 3
  if kill -0 "$pid" 2>/dev/null; then
    # 浏览器仍在运行：等它结束，随后 cleanup 会关闭服务器
    wait "$pid"
    return $?
  fi
  wait "$pid"
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "浏览器已交由已有实例打开页面。"
    echo "本地服务器保持运行：$url"
    echo "游玩结束后请回到本终端按 Ctrl+C 停止服务器。"
    # 保持服务器存活，直到用户 Ctrl+C（或脚本被终止）
    while true; do sleep 3600; done
  fi
  return "$rc"
}

# ---------------- 主流程 ----------------
if ! resolve_browser; then
  echo "错误：未找到可用的浏览器（已尝试 chromium/chromium-browser/google-chrome/kylin-browser/firefox 等）。" >&2
  echo "      请安装浏览器，或用 --browser /path/to/browser 指定。" >&2
  echo "      银河麒麟可执行：sudo apt install chromium 或 sudo apt install firefox-esr" >&2
  exit 1
fi

print_diagnostics

case "$MODE" in
  file)
    URL="$(to_file_url "$ROOT/index.html")"
    echo "启动 URL: $URL"
    run_browser "$URL"
    exit $?
    ;;
  serve)
    if ! start_server; then exit 1; fi
    launch_http
    exit $?
    ;;
  auto)
    URL="$(to_file_url "$ROOT/index.html")"
    echo "启动 URL: $URL"
    echo "（file:// 直接打开；若浏览器进程异常退出会自动回退到本地 HTTP 服务器）"
    run_browser "$URL" &
    pid=$!
    sleep 3
    if kill -0 "$pid" 2>/dev/null; then
      wait "$pid"
      exit $?
    fi
    wait "$pid"
    rc=$?
    if [ "$rc" -eq 0 ]; then
      # 浏览器可能把 URL 交给已在运行的实例后立即退出；按成功处理
      exit 0
    fi
    echo "file:// 启动失败（浏览器退出码 $rc），尝试本地 HTTP 服务器回退…"
    if ! start_server; then
      echo "回退失败：file:// 与本地 HTTP 均不可用。请参考 docs/KYLIN.md 排查。" >&2
      exit 1
    fi
    launch_http
    exit $?
    ;;
esac
