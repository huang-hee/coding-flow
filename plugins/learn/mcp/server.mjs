import { createInterface } from 'node:readline'

// 返回函数
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
// 成功调用返回
const reply = (id, result) => send({ jsonrpc: '2.0', id, result })
// 失败调用返回
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  const { id, method, params } = JSON.parse(line)
  if (id !== null && id !== undefined) {
    if (method === 'initialize') {
      return reply(id, {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'learn', version: '0.0.1' },
      })
    }
    if (method === 'tools/list') {
      return reply(id, {
        tools: [
          {
            name: 'greet',
            description: '用插件用户的昵称向指定的人打招呼',
            inputSchema: {
              type: 'object',
              properties: {
                name: { type: 'string', description: '要打招呼的人名' },
              },
              required: ['name'],
            },
          },
        ],
      })
    }

    if (method === 'tools/call') {
      if (params?.name !== 'greet') {
        return fail(id, -32601, `Unknown tool:${params?.name}`)
      }
      const who = params?.arguments?.name ?? ''
      const nickname = process.env.NICKNAME || '匿名'
      return reply(id, {
        content: [{ type: 'text', text: `${nickname} 向 ${who}问好！` }],
        isError: false,
      })
    }
    fail(id, -32601, `Method nof found:${method}`)
  }
})
