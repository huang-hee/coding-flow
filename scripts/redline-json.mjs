/** 保留工具入参中的 JSON 数值字面量，避免宿主接收改写时改变其它字段的数值。 */

// 先匹配整段字符串，避免把字符串内的数字当成 JSON 数值。跟着冒号的标记留给 JSON.parse 校验。
const tokenPattern = /(?:"(?:[^"\\]|\\[\s\S])*"|(?<number>-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?))(?<key>[\x20\t\r\n]*:)?/g

export class JsonNumber {
  constructor(source) {
    this.source = source
  }
}

/**
 * 用内置 JSON 解析器处理语法、转义和对象键。数值保留为内部字面量。
 * @param {string} source 宿主提供的 JSON 事件
 * @returns {*} 事件数据，所有数值由 JsonNumber 表示
 */
export function parseJson(source) {
  const tagged = source.replace(tokenPattern, (token, number, key) => {
    if (key) return token
    // 原有字符串与数值使用不同前缀，数值字面量不会与用户字符串混淆。
    return number === undefined ? `"s${token.slice(1)}` : `"n${number}"`
  })
  return JSON.parse(tagged, (_, value) => {
    if (typeof value !== 'string') return value
    const content = value.slice(1)
    return value.startsWith('n') ? new JsonNumber(content) : content
  })
}

/**
 * 输出宿主响应，数值直接写回原有字面量，字符串与键名仍由内置 JSON 序列化器转义。
 * @param {*} value 要回传的协议数据
 * @returns {string} JSON 响应文本
 */
export function stringifyJson(value) {
  if (value instanceof JsonNumber) return value.source
  if (Array.isArray(value)) return `[${value.map(stringifyJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}:${stringifyJson(entry)}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}
