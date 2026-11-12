#!/usr/bin/env python3
"""光标守卫：检测测试期间是否有程序非法移动用户的系统鼠标。

背景：无头浏览器（--headless=new）仍是完整浏览器实例，
CDP 的 Input.dispatchMouseEvent 可能真实移动系统鼠标指针，
requestPointerLock() 会把真实鼠标锁进画面并隐藏。
本工具把"有没有动用户的鼠标"变成可自动判定的事实。

⚠️ 关于动态采样（watch 子命令）的重要说明
  动态采样读的是**系统光标位置**，它无法区分"程序移动"和"用户自己动鼠标"——
  两者都会让坐标变化。因此 watch 只能作为**辅助参考**，不能单独作为判据：
    - 曾实测出现"采样到大量位移，但注入并不复现"的情况，
      原因是采样窗口正好撞上用户正在操作鼠标。
  真正可靠的判据是 **scan（静态扫描）**：直接检查测试代码里
  是否存在会动用户设备的 API —— 这是确定性的，与用户行为无关。
  运行时还有 browsercheck 自带的「鼠标自检」（检查指针锁定被中和）。

用法：
  python tools/cursor-guard.py scan <文件...>              # 静态扫描（推荐，主判据）
  python tools/cursor-guard.py watch <秒> <命令...>        # 动态采样（辅助参考）
  python tools/cursor-guard.py sample                      # 打印当前光标位置

例：
  python tools/cursor-guard.py scan test/browsercheck.js
  python tools/cursor-guard.py watch 300 node test/browsercheck.js http://127.0.0.1:8787/
  npm run test:browser:safe     # = watch 那条（动态参考）

退出码：静态扫描发现禁用 API → 1；动态采样无法区分，恒返回 0。
"""
import ctypes
import os
import re
import subprocess
import sys
import tempfile
import time

class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

_user32 = ctypes.windll.user32

SAMPLE_INTERVAL = 0.05     # 秒
STATIC_THRESHOLD = 8       # px，小于此值算"静止"

# 静态扫描：测试脚本里绝对不能出现的 API（它们会动用户设备）
FORBIDDEN_API = [
    ("Input.dispatchMouseEvent", r"\bdispatchMouseEvent\b"),
    ("Input.dispatchTouchEvent", r"\bdispatchTouchEvent\b"),
    ("Input.setInterceptDrags",  r"\bsetInterceptDrags\b"),
    ("Input.insertText",         r"\bInput\s*\.\s*insertText\b"),
]


def cursor_pos():
    p = POINT()
    if not _user32.GetCursorPos(ctypes.byref(p)):
        return None
    return (p.x, p.y)


def scan(paths):
    """静态扫描：检查脚本里是否出现会动用户设备的 API。确定性检查，不受用户操作干扰。"""
    bad = 0
    for p in paths:
        try:
            with open(p, "r", encoding="utf-8", errors="replace") as f:
                src = f.read()
        except OSError as e:
            print("  跳过 %s（%s）" % (p, e))
            continue
        # 去掉行注释，避免把"警告文案"误判为真实调用
        code = "\n".join(l.split("//")[0] for l in src.splitlines())
        hits = [name for name, pat in FORBIDDEN_API if re.search(pat, code)]
        if hits:
            bad += 1
            print("  ❌ %s → %s" % (p, ", ".join(hits)))
        else:
            print("  ✅ %s → 无禁用 API" % p)
    return bad


def sample(cmd):
    """运行 cmd，并在期间持续采样光标位置。返回 (样本集, 输出)

    输出走临时文件而不是 PIPE：管道缓冲区写满会让子进程阻塞死锁。
    """
    positions = []
    tmp = tempfile.NamedTemporaryFile(mode="w+", suffix=".log", delete=False, encoding="utf-8")
    try:
        proc = subprocess.Popen(cmd, stdout=tmp, stderr=subprocess.STDOUT,
                                text=True, encoding="utf-8", errors="replace")
        while proc.poll() is None:
            positions.append(cursor_pos())
            time.sleep(SAMPLE_INTERVAL)
        proc.wait()
    finally:
        tmp.close()
        with open(tmp.name, "r", encoding="utf-8", errors="replace") as f:
            out = f.read()
        try:
            os.unlink(tmp.name)
        except OSError:
            pass
    positions.append(cursor_pos())
    return positions, out


def main():
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help", "help"):
        print(__doc__)
        return 0 if len(sys.argv) > 1 else 1

    if sys.argv[1] == "sample":
        print(cursor_pos())
        return 0

    if sys.argv[1] == "scan":
        paths = sys.argv[2:]
        if not paths:
            print("用法: python tools/cursor-guard.py scan <文件...>")
            return 1
        print("=== 静态扫描（确定性主判据，不受用户鼠标操作干扰）===")
        bad = scan(paths)
        print("结论: %s" % ("❌ 发现禁用 API" if bad else "✅ 未发现禁用 API"))
        return 1 if bad else 0

    if sys.argv[1] == "watch":
        seconds = float(sys.argv[2])
        cmd = sys.argv[3:]
        if not cmd:
            print("用法: python tools/cursor-guard.py watch <秒> <命令...>")
            return 1
        before = cursor_pos()
        print("测试前光标: %s" % (before,))
        positions, out = sample(cmd)
        after = cursor_pos()
        print("--- 命令输出 ---")
        print(out.rstrip())
        print("--- 光标采样（辅助参考）---")
        pts = [p for p in positions if p]
        deltas = []
        for i in range(1, len(pts)):
            dx = pts[i][0] - pts[i - 1][0]
            dy = pts[i][1] - pts[i - 1][1]
            deltas.append((dx * dx + dy * dy) ** 0.5)
        moving = sum(1 for d in deltas if d > STATIC_THRESHOLD)
        ratio = moving / len(deltas) if deltas else 0.0
        print("  采样 %d 次 | 位置变化比例 %.0f%% | 最大单次变化 %dpx" % (
            len(pts), ratio * 100, round(max(deltas)) if deltas else 0))
        print("  测试后光标: %s" % (after,))
        if ratio < 0.02:
            print("  结论: ✅ 光标全程静止")
        else:
            print("  结论: ⚠️ 光标有变化，但**无法区分**是程序移动还是用户自己动")
            print("        （动态采样只能作参考，主判据请用 scan 静态扫描 + 运行时「鼠标自检」）")
        return 0

    print("未知参数: %s" % sys.argv[1])
    return 1


if __name__ == "__main__":
    sys.exit(main())
