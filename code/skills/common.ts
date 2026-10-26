/**
 * @module 技能函数需要用得到通用能力
 */

import { dirname } from 'node:path'
import { accessSync, existsSync, PathLike, readFileSync, writeFileSync, constants } from 'node:fs'
import { ISkillResult } from '../types/skill'

/**
 * 读取文件内容函数
 * @param file_path 文件路径
 * @param encoding 编码
 * @returns 文件内容
 * @throws 会抛出文件路径不存在，无读取权限等异常
 */
export const readFileContent = (file_path: PathLike, encoding: BufferEncoding = 'utf8'): string => {
  return readFileSync(file_path, encoding)
}

/**
 * 写入文件内容函数，直接覆盖写回原文件，不删掉再新建，也不新建临时文件顶替它
 * @param file_path 文件路径
 * @param content 文件内容
 * @param encoding 编码
 * @throws 会抛出无写入权限、磁盘已满等异常
 */
export const writeFileContent = (file_path: PathLike, content: string, encoding: BufferEncoding = 'utf8'): void => {
  writeFileSync(file_path, content, encoding)
}

/**
 * 判断给的文件路径内容是不是合法路径值：按当前系统的命名规则逐段校验写法，可以是目录或者文件也可能是一段文本；不看存不存在、能不能写
 *  - 先看值是不是在表达一个路径（文件或目录），而不是内容本身；是内容（比如一段正文、一句描述）直接返回 false
 *  - 所有系统：不能是空串或只有空白，不能是空字符
 *  - Windows 再看根（盘符、UNC 前缀）之后的每一段，. 和 .. 跳过：
 *    - 不能含 <>:"|?* 和 1~31 的控制字符；/ 和 \ 是分隔符，拆段后不会留在段里
 *    - 不能是保留设备名 CON、PRN、AUX、NUL、COM1~9、LPT1~9，COM、LPT 后接 ¹²³ 也算，带扩展名同样不行，比如 NUL.txt
 *    - 不能以空格或点结尾
 *  - 段长和总长的上限跟文件系统走
 * @param value 文件路径字符串
 * @returns 有效路径返回 true，不传或者传的不是有效路径则返回false
 */
export declare function isLegalFilePath(value: string): boolean

/**
 * 判断文件可不可写，只检查，不读内容也不写入
 *  - 路径不存在：向上找到最近的存在的目录，最多到根目录，找不到或没有写权限都不可写
 *  - 路径存在且是文件：看文件有没有写权限
 *  - 路径存在且是目录：看目录有没有写权限
 * @param value 文件路径
 * @returns 返回是否可写：true可写，false不可写
 */
export function canWrite(value: string): boolean {
  // 路径不存在就向上找最近的存在的目录，dirname 到根目录时返回自身，说明到顶了还没找到
  let target = value
  while (!existsSync(target)) {
    const parent = dirname(target)
    if (parent === target) return false
    target = parent
  }
  // 文件看文件的写权限，目录看目录的写权限，没有写权限时 accessSync 抛错
  try {
    accessSync(target, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 读取传入参数，参数可能是路径或者文件内容，也可能是两者的列表
 * 是路径就读文件内容；路径不存在、不是文件、没有读权限、内容为空，都按没给处理返回 undefined；不是路径就当作内容本身
 * @param file 文件路径或文件内容参数，可传递单个，也可传递列表
 * @returns 文件内容和过程产生的异常信息
 */
export function resolveFileContent(file?: string | string[]): { content?: string; errors: string[] } {
  // 把参数解析成数组统一处理
  const values = Array.isArray(file) ? file : [file]
  const contents: string[] = []
  const errors: string[] = []
  // 这里在for里try catch 是为了把所有数据都处理完，来获取完整的异常信息
  if (values.length > 0) {
    // 存在则获取内容
    for (const value of values) {
      if (value) {
        try {
          // 如果是文件路径，则读取文件内容，否则直接使用
          const file_content = isLegalFilePath(value) ? readFileContent(value) : value
          // 获取到内容则放进内容列表，最后按换行拼接，第一段前面不加换行
          if (file_content) contents.push(file_content)
        } catch (err) {
          errors.push((err as unknown as { message: string }).message)
        }
      }
    }
  }
  // 返回参数，没有内容按没给处理
  return { content: contents.join('\n') || undefined, errors }
}

/**
 * 判断异常是不是写入中途被打断，比如用户中断执行、进程被终止，由宿主环境给出
 * @param err 捕获到的异常
 * @returns 是写入中途被打断返回 true
 */
export declare function isInterrupted(err: unknown): boolean

/**
 * 生成模型信息函数，这些信息不管是前台还是后台，都可以从上下文模型中获取到
 * @returns 返回模型执行相关信息,按照格式${Agent模型名}<${Effort档位}><${技能名@插件名}>返回
 *          - opus5.5<xhigh><update-file@coding-flow>
 */
export declare function getModelInfo(): string

/**
 * 模型解析：将规则参数解析为规则列表：
 *     - 先调用resolveFileContent读取到规则内容：content
 *     - 解析规则内容得到要求列表，解析过程不能因为产生异常就把已经解析的规则丢失
 *     - 没有内容或者文件路径不对则当作规则列表为空
 * @param rules 规则文件路径或文件内容参数，可传递单个，也可传递列表
 * @returns 解析好的规则列表
 */
export declare function parseRuleList(rules?: string | string[]): string[]

/**
 * 生成技能调用执行后的额外数据
 * @param skill_execution_context 技能执行过程上下文，上下文是agent执行中能拿到的数据，不需要额外逻辑获取，类型我不清楚
 * @returns 不在返回数据中的其他数据，对用户或者后续agent运行有帮助的数据
 */
export declare function getSkillExecutedExtraData(skill_execution_context: unknown): unknown

/**
 * 函数执行上下文，这里仅仅作为一个变量代表，实际上是agent调用skill过程产生的数据
 */
export let skill_execution_context: unknown = undefined

/**
 * 生成skill函数执行结果数据
 * @param success 是否执行成功，可以作为唯一凭证，
 * @param data 执行结果
 * @param reason 执行过程异常数据，一般在执行失败返回，偶尔执行成功也会返回过程中的非阻塞异常数据
 * @returns 统一格式的结果数据，后续任务需要时根据data类型获取自己需要的数据
 */
export function generateSkillResult<T>(data: T, success: boolean, reason?: string): ISkillResult<T> {
  return { success, data, reason, model: getModelInfo(), extra: getSkillExecutedExtraData(skill_execution_context) }
}
