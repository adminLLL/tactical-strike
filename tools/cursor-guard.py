#!/usr/bin/env python3
"""光标守卫：读取系统鼠标位置，确认测试期间光标没有被接管/移动。

背景：无头浏览器（--headless=new）仍是完整浏览器实例，
CDP 的 Input.dispatchMouseEvent(mouseMoved) 会真实移动系统鼠标指针，
requestPointerLock() 会把真实鼠标锁进画面并隐藏。
本工具用 ctypes 只读采样光标位置，把"有没有动用户的鼠标"变成可自动判定的事实。

只做只读采样，不修改光标位置。

用法：
  python tools/cursor-guard.py sample                 # 打印当前光标位置一次
  python tools/cursor-guard.py watch <秒> <命令...>   # 采样期间执行命令并报告位移

例：
  python tools/cursor-guard.py watch 300 node test/browsercheck.js http://127.0.0.1:8787/
  npm run test:browser:safe      # 等价于上面那条（已配好）

退出码：光标被移动 → 1；未移动 → 0。
"""
import ctypes
import os
import subprocess
import sys
import tempfile
import time

class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

_user32 = ctypes.windll.user32


def cursor_pos():
    p = POINT()
    if not _user32.GetCursorPos(ctypes.byref(p)):
        return None
    return (p.x, p.y)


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
            time.sleep(0.05)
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

    if sys.argv[1] == "watch":
        seconds = float(sys.argv[2])
        cmd = sys.argv[3:]
        before = cursor_pos()
        print("测试前光标: %s" % (before,))
        positions, out = sample(cmd)
        after = cursor_pos()
        unique = sorted(set(p for p in positions if p))
        moved = len(unique) > 1
        print("--- 命令输出 ---")
        print(out.rstrip())
        print("--- 光标采样 ---")
        print("采样次数: %d   不同位置数: %d" % (len(positions), len(unique)))
        if len(unique) > 1:
            print("位置轨迹(前 12 个): %s" % (unique[:12],))
        print("测试后光标: %s" % (after,))
        if moved:
            print("结论: ❌ 光标被移动了！")
        else:
            print("结论: ✅ 光标全程未移动")
        return 1 if moved else 0

    print("未知参数: %s" % sys.argv[1])
    return 1


if __name__ == "__main__":
    sys.exit(main())
