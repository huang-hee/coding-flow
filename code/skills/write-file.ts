/** 写入文件技能，把写入内容按参考模板写成文档 */
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, extname, format, isAbsolute, join, resolve, sep } from 'node:path'
import { ISkillResult } from '../types/skill'
import { EWriteFileStatus, EWritePathType, IParsedTemplateData, IWriteFileResult, TTemplateStructure } from '../types/operate-file'
import { applyRuleList, generateSkillResult, isInterrupted, parseRuleList, resolveFileContent, writeFileContent, isLegalFilePath, canWrite } from './common'
import { IRuleItem } from '../types/common'

/**
 * 判断产物落点是不是文件路径：存在时看实际类型，不存在时看有没有扩展名
 * @param output 产物落点
 * @returns 是文件路径返回 true，是目录返回 false
 */
function isFileOutput(output: string): boolean {
  return existsSync(output) ? statSync(output).isFile() : extname(output) !== ''
}

/**
 * 模型解析：生成内容骨架
 *  - 写入内容自带骨架（章节标题、段落等）就取它的结构
 *  - 否则按内容推导类型（需求文档、设计文档、技术方案、说明文档、总结报告、会议纪要、计划书、流程等）
 *  - 先看项目里同类型文件怎么写，没有可参考的，按该类型的常见结构推导；常见结构也拿不准时，再通过网络查找
 * @param content 写入内容
 * @returns 内容骨架；类型也推不出来时返回 undefined
 */
declare function parseContentSkeleton(content: string): string | undefined

/**
 * 模型解析：从参考模板里提取要求、标题或段落说明、示例，生成以分区标题为 key 的 对象 作为模板信息，并只保留纯粹的骨架
 *  - 要求按语义认：对怎么写的约束都算要求，比如格式、写法、编号、篇幅、没有内容时怎么处理，不管模板里标的是要求、说明还是文档约定；分区写什么、示例本身不算要求
 * @param template 参考模板内容
 * @returns 模板信息和只保留纯粹骨架的参考模板
 */
declare function parseTemplateSkeleton(template: string): { data?: IParsedTemplateData; errors?: string[] }

/**
 * 模型行为：把模板结构里各分区的要求并入规则列表，来源标 ERuleSource.TEMPLATE
 *  - 按优先级链合并：rules参数内容>模板结构里的要求>路径加载规则>项目规则>全局规则，冲突时取优先级高的，其余不冲突的照常生效
 *  - 分区里的要求只对所在分区生效，并入时写明所属分区
 *  - 原地并入，applyRuleList 让并入后的规则列表对后面的步骤同样持续生效
 * @param rule_list 规则列表，parseRuleList 的结果
 * @param template_structure 解析出的模板结构
 */
declare function mergeTemplateRuleList(rule_list: IRuleItem[], template_structure: TTemplateStructure): void

/**
 * 模型生成：当内容自带模板和提供的模板文件也解析出骨架时，则以模板信息的标题说明与语义为准，合并两份骨架；合并标准为骨架层级以模板为准，内容骨架向模板骨架合并；
 *         如果内容骨架无法全部合并入模板骨架时，则扩展模板骨架，增加新的骨架分区来兼容
 * @param template_skeleton 模板骨架文本
 * @param content_skeleton 内容骨架文本
 * @returns 合并好的模板骨架
 *          - structure 合并好的骨架结构信息
 *          - skeleton 合并后的骨架文本信息
 */
declare function mergeContentAndTemplateSkeleton(template_skeleton: IParsedTemplateData, content_skeleton: string): IParsedTemplateData

/**
 * 模型判断：按内容骨架、模板结构和规则信息生成文件内容
 *  - 按最终骨架编排分区顺序和内容
 *  - 内容不增不减，只改组织形式（排版、归类、顺序、拆合，以及拆分后为通顺所需的衔接措辞），顶级标题不在信息之列；删除没有内容的分区
 * @param content 写入内容
 * @param template_skeleton 最终的内容骨架
 * @param template_structure 解析后的模板节点，没有时不传
 * @param rule_lists 规则列表，已并入模板结构里的要求
 * @returns - text: 按内容骨架、模板结构和规则信息生成的内容文本
 *          - filled_leaves: 模板骨架中最末级分区有内容的分区数，没有模板信息时为 0
 */
declare function generateWriteContent(
  content: string,
  template_skeleton: string | undefined,
  template_structure: TTemplateStructure | undefined,
  rule_lists: IRuleItem[],
): { text: string; filled_leaves: number }

/**
 * 模型生成：按项目目录结构定出产物落点目录，只定目录名，目录在写入时创建
 * @param text 文件内容
 * @returns 有匹配的选匹配度最高的目录，没有就在项目目录下生成一个新目录名
 */
declare function generateOutputDir(text: string): string

/**
 * 模型生成：生成文件名
 *  - 基名取文件内容的顶级标题；没有就按内容推导一个标题
 *  - 文件名是基名 + 扩展名，必须是当前系统的合法文件名
 * @param text 文件内容
 * @returns 文件名，推导不出标题时返回 undefined
 */
declare function generateFileName(text: string): string | undefined

/**
 * 避重名：与目录下已有文件比对，撞名在基名后拼 _yyyyMMddHHmmss，仍撞名再拼 _<序号>，序号从 2 起递增直到不撞名
 * 目录不存在时目录下没有文件，不会撞名，原样返回
 * @param dir 产物落点目录
 * @param file_name 文件名
 * @returns 不撞名的文件名
 */
function generateUnDuplicateFileName(dir: string, file_name: string): string {
  const isTaken = (name: string) => existsSync(join(dir, name))
  if (!isTaken(file_name)) return file_name
  // 后缀拼在基名后、扩展名前
  const ext = extname(file_name)
  // 获取当前时间拼接到目录上直到不是目录下已存在的文件
  const now = new Date()
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join('')
  const stamped = `${file_name.slice(0, file_name.length - ext.length)}_${stamp}`
  if (!isTaken(stamped + ext)) return stamped + ext
  let index = 2
  while (isTaken(`${stamped}_${index}${ext}`)) index++
  return `${stamped}_${index}${ext}`
}

/**
 * 递归数出模板信息里的最末级分区数
 * @param info 模板信息
 * @returns 最末级分区数
 */
function countLeaves(info: TTemplateStructure): number {
  let count = 0
  for (const section of info.values()) count += (section?.children?.size || 0) > 0 ? countLeaves(section.children!) : 1
  return count
}

/**
 * 把文件内容一次写入写入路径，不分多次追加：分多次写一旦中途失败，落点会留下缺整节的半截文件
 *  - 文件已存在：直接全内容覆盖，不删除原文件新建，也不在原内容前后追加
 *  - 文件不存在：先创建路径中不存在的目录，再新建文件写入
 * @param write_path 写入路径
 * @param text 文件内容
 * @returns 写入路径的性质：覆盖或新建
 * @throws 创建目录或写入失败时抛出异常
 */
function writeDocument(write_path: string, text: string): EWritePathType {
  const existed = existsSync(write_path)
  // recursive 时中间目录一并创建，目录已存在也不报错
  if (!existed) mkdirSync(dirname(write_path), { recursive: true })
  writeFileContent(write_path, text)
  return existed ? EWritePathType.OVERWRITE : EWritePathType.CREATE
}

/** 返回写入位置的完整路径。POSIX 上保留原路径中的 ..，它前面可能是符号链接。 */
function fullWritePath(file: string): string {
  if (sep === '\\') return resolve(file)
  return isAbsolute(file) ? file : format({ dir: resolve(), root: sep, base: file })
}

/**
 * 写入文件函数：Agent把内容按参考模板和要求写成规范的文档
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param content 写入内容，必传；可以是文件路径或者内容列表，给多个时按顺序合并，不传、传入的路径读取出错、读取出的合并结果为空，则返回异常
 * @param output 写入文件地址：目录或文件路径，没给或者不合法时按项目结构由模型生成一个地址
 * @param template 参考模板：模板内容或文件路径，没给时按无参考模板的场景走
 * @param rules 对写入内容的要求；可以是文件路径或者内容列表；没有传入则只有上下文里已加载的规则和模板结构里的要求参与
 * @returns 成功、结果数据和模型信息。未写入或被中断时，结果数据只含状态；写入成功时附写入路径、性质、最终骨架，有模板结构时附章节占比。异常记在外层原因中
 */
export default async function writeFile(
  content: string | string[],
  output?: string,
  template?: string,
  rules?: string | string[],
): Promise<ISkillResult<IWriteFileResult> & { model: string }> {
  // 所有异常信息
  const all_errors: string[] = []
  // 规则约定：定出规则列表并让它对后面的整个过程持续生效，读取异常不阻断；写入内容是要写进文件的正文，不从中提取要求
  const { rule_list, errors: rule_errors } = parseRuleList(rules)
  if (rule_errors.length > 0) all_errors.push(...rule_errors)
  applyRuleList(rule_list, all_errors)

  // 1、验证写入内容读取，传入的是路径的话，读取的过程发生异常，比如没有读权限，则返回异常数据
  const { content: write_content, errors: content_errors } = resolveFileContent(content)
  const { content: template_content, errors: template_errors } = resolveFileContent(template)
  all_errors.push(...template_errors)
  if (content_errors.length > 0) return generateSkillResult({ status: EWriteFileStatus.NOT_WRITTEN }, false, [...content_errors, ...all_errors].join('\n'))
  if (!write_content) return generateSkillResult({ status: EWriteFileStatus.NOT_WRITTEN }, false, ['没有写入内容', ...all_errors].join('\n'))

  // 2、验证写入文件地址是否合法且可写入，有效路径+无写入权限则返回异常
  let final_output: string | undefined
  if (output && isLegalFilePath(output)) final_output = output
  else all_errors.push('没提供产物落点或落点不是合法路径')
  // 是有效路径，但是没有写入权限
  if (final_output && !canWrite(final_output))
    return generateSkillResult({ status: EWriteFileStatus.NOT_WRITTEN }, false, ['产物落点不可写', ...all_errors].join('\n'))
  // 3、生成模板骨架：
  //   a、有模板内容时解析模板骨架和模板结构，模板结构里的要求并入规则列表。
  //   b、从写入内容解析内容骨架。
  //   c、存在模板骨架和内容骨架时，合并2份骨架为最终骨架：
  //    - 以模板信息的标题说明与语义为准，合并两份骨架；合并标准为骨架层级以模板为准，内容骨架向模板骨架合并；
  //    - 如果内容骨架无法全部合并入模板骨架时，则扩展模板骨架，增加新的骨架分区来兼容
  //   d、2者有任一个不存在，另一个有，则以有值的为最终骨架。
  //   e、2者都不存在时，则返回错误
  // 模板骨架文本
  let template_skeleton: string | undefined
  // 模板章节结构
  let template_structure: TTemplateStructure | undefined
  // 解析模板骨架
  if (template_content) {
    const { data, errors: skeleton_errors } = parseTemplateSkeleton(template_content)
    // 写入异常
    if (Array.isArray(skeleton_errors) && skeleton_errors?.length > 0) all_errors.unshift(...skeleton_errors)
    // 有骨架则赋值
    if (data?.skeleton) template_skeleton = data?.skeleton
    // 有结构则赋值
    if (data?.structure) template_structure = data.structure
    // 模板结构里的要求并入规则列表
    if (template_structure) mergeTemplateRuleList(rule_list, template_structure)
  }

  // 这里开始解析内容骨架
  const content_skeleton = parseContentSkeleton(write_content)
  if (template_skeleton && content_skeleton) {
    // 两边都有需要2边合并，以模板骨架为主
    const mergedData = mergeContentAndTemplateSkeleton({ skeleton: template_skeleton, structure: template_structure }, content_skeleton)
    template_skeleton = mergedData.skeleton
    template_structure = mergedData.structure
  } else if (content_skeleton) {
    // 只有内容骨架时，已解析的规则仍保留，模板结构不参与编排和章节统计
    template_skeleton = content_skeleton
    template_structure = undefined
  }
  // 最后发现没有合适的骨架，只能返回异常
  if (!template_skeleton) return generateSkillResult({ status: EWriteFileStatus.NOT_WRITTEN }, false, ['无法解析或找到匹配模板', ...all_errors].join('\n'))

  // 4. 按内容骨架、模板结构和规则信息生成文件内容
  const { text, filled_leaves } = generateWriteContent(write_content, template_skeleton, template_structure, rule_list)

  // 5. 生成写入文件路径：根据final_output判断是文件就用它；是目录或没给时定出目录，再生成目录下的文件名
  let write_path_type: EWritePathType | undefined
  if (!final_output || !isFileOutput(final_output)) {
    // 没给产物落点时按项目目录结构定出目录
    if (!final_output) write_path_type = EWritePathType.DERIVED_PATH
    // 目录或生成目录
    const dir = final_output ?? generateOutputDir(text)
    // 生成文件名
    const file_name = generateFileName(text)
    if (!file_name) return generateSkillResult({ status: EWriteFileStatus.NOT_WRITTEN }, false, ['无法生成文档文件名', ...all_errors].join('\n'))
    final_output = join(dir, generateUnDuplicateFileName(dir, file_name))
  }

  // 6. 写入文件
  try {
    const write_type = writeDocument(final_output, text)
    if (!write_path_type) write_path_type = write_type
  } catch (err) {
    // 写入被中断标被中断，其余标未写入，都写清是什么异常
    const status = isInterrupted(err) ? EWriteFileStatus.INTERRUPTED : EWriteFileStatus.NOT_WRITTEN
    return generateSkillResult({ status }, false, [`写入文件异常：${(err as Error).message}`, ...all_errors].join('\n'))
  }

  // 组装结果数据
  const res: IWriteFileResult = { status: EWriteFileStatus.WRITTEN, path: fullWritePath(final_output), write_path_type }
  // 7. 判断章节占比，低于50%时表示模板准确度不够，写入异常信息
  if (template_structure?.size) {
    const total_leaf_count = countLeaves(template_structure)
    if (filled_leaves / total_leaf_count < 0.5) {
      all_errors.unshift('内容模板不符合要求，模板章节分区数远超内容分配')
    }
    res.structure_rate = `${filled_leaves}/${total_leaf_count}`
  }
  if (template_skeleton) res.skeleton = template_skeleton
  return generateSkillResult(res, true, all_errors.join('\n') || undefined)
}
