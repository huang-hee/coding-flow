#!/usr/bin/env python3
"""为本仓库缓存刷新持有系统文件锁，并将锁交给 Node 工作进程。"""

import fcntl
import math
import os
import stat
import sys
import time


def main():
    lock_path, budget, node, script = sys.argv[1:]
    deadline = time.monotonic() + int(budget) / 1000
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise RuntimeError("插件刷新锁必须是普通文件")
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("等待插件刷新锁超过总时间预算")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(min(0.05, remaining))

        remaining_ms = math.floor((deadline - time.monotonic()) * 1000)
        if remaining_ms <= 0:
            raise TimeoutError("插件缓存刷新超过总时间预算")
        # exec 保留同一把锁；安装子进程也继承该描述符，最后一个持有者退出才释放。
        os.set_inheritable(fd, True)
        os.execv(node, [node, script, "--locked", str(fd), str(remaining_ms)])
    finally:
        os.close(fd)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"插件刷新锁执行失败：{error}", file=sys.stderr)
        sys.exit(1)
