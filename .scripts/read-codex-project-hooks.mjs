import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// app-server 使用逐行 JSON；收到 initialize 响应后才能查询当前项目的 hook。
export async function readCodexProjectHooks(cwd, timeout) {
  const server = spawn('codex', ['app-server', '--stdio'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: server.stdout })
  const send = (message) => server.stdin.write(JSON.stringify(message) + '\n')

  try {
    return await new Promise((resolve, reject) => {
      // CLI 启动器的子进程可能仍持有管道，超时必须能直接结束查询。
      const timer = setTimeout(() => {
        reject(new Error('Codex app-server 查询 hooks/list 超时'))
        server.kill('SIGKILL')
        server.stdout.destroy()
      }, timeout)
      server.once('error', reject)
      server.stdin.on('error', reject)
      lines.on('error', reject)
      server.once('close', (code, signal) => {
        clearTimeout(timer)
        reject(new Error(`Codex app-server 在返回 hooks/list 前退出（${signal ?? code}）`))
      })
      lines.on('line', (line) => {
        try {
          const reply = JSON.parse(line)
          if (reply.id !== 1 && reply.id !== 2) return
          if (reply.error) throw new Error(reply.error.message)
          if (reply.id === 1) {
            send({ method: 'initialized' })
            send({ id: 2, method: 'hooks/list', params: { cwds: [cwd] } })
          } else {
            const hooks = reply.result?.data?.[0]?.hooks
            if (!Array.isArray(hooks)) throw new Error('hooks/list 响应中缺少项目 hook 列表')
            resolve(hooks)
          }
        } catch (error) {
          reject(error)
        }
      })
      send({
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'coding_flow_dev_hook', version: '1' }, capabilities: { experimentalApi: true, requestAttestation: false } },
      })
    })
  } finally {
    lines.close()
    server.stdin.end()
  }
}
