import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// 为外层 40 秒开发 hook 留出错误输出时间；等待和刷新共用这一预算。
export const refreshTimeoutMs = 35000

export const remainingTime = (deadline, limit = Infinity) => {
  const remaining = Math.floor(deadline - performance.now())
  if (remaining <= 0) throw new Error('插件缓存刷新超过总时间预算')
  return Math.min(remaining, limit)
}

// Python 取得系统锁后直接 exec 工作进程；不删除锁文件，也不按 PID 回收锁。
export const runWithRefreshLock = (path, deadline, script) => {
  const timeout = remainingTime(deadline)
  return execFileSync('python3', [fileURLToPath(new URL('./plugin-refresh-lock.py', import.meta.url)), path, String(timeout), process.execPath, script], {
    encoding: 'utf8',
    timeout,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}
