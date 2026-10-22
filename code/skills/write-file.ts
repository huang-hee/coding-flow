/** 写入文件技能，把写入内容按参考模板写成文档 */
import { ESkillName } from '../types/flow'
import type { IRequirementItem, ISkillResultInfo } from '../types/skill'
import { getModelInfo, isInterrupted, parseRequirements, resolveParam } from '../utils/skill'

/** 写入文件入参 */
export interface IWriteFileParamsInfo {
  /** 写入内容，必给；可以是文件路径，给多段时按顺序合并 */
  content: string | string[]
  /** 产物落点：目录或文件路径，没给时按项目目录结构生成 */
  output?: string
  /** 参考模板：模板内容或文件路径，没给时按无参考模板的场景走 */
  template?: string
  /** 要求：要求内容或文件路径，没给时要求列表为空 */
  requirements?: string
}

/** 写入状态枚举 */
export enum EWriteFileStatus {
  /** 已写入 */
  WRITTEN = 'written',
  /** 未写入 */
  NOT_WRITTEN = 'not-written',
  /** 被中断 */
  INTERRUPTED = 'interrupted',
}

/** 写入文件返回 */
export interface IWriteFileResultInfo extends ISkillResultInfo<EWriteFileStatus> {
  /** 写入的完整路径，没有不返回 */
  path?: string
}

/** 模板信息里的一个分区 */
export interface ITemplateSectionInfo {
  /** 分区里的要求 */
  requirements: string[]
  /** 标题或段落说明 */
  description?: string
  /** 示例 */
  examples: string[]
  /** 子分区 */
  children: TTemplateInfo
}

/** 模板信息：以分区标题为 key 的嵌套 Map */
export type TTemplateInfo = Map<string, ITemplateSectionInfo>

/** 解析后的参考模板 */
export interface IParsedTemplateInfo {
  /** 模板信息 */
  info: TTemplateInfo
  /** 只保留纯粹骨架的参考模板 */
  skeleton: string
}

/** 生成文件内容的输入 */
export interface IComposeParamsInfo {
  /** 写入内容 */
  content: string
  /** 内容模板 */
  contentSkeleton?: string
  /** 参考模板的骨架 */
  templateSkeleton?: string
  /** 模板信息 */
  templateInfo?: TTemplateInfo
  /** 要求列表 */
  requirements: IRequirementItem[]
}

/** 生成的文件内容 */
export interface IComposedInfo {
  /** 文件内容 */
  text: string
  /** 有内容的「模板信息」最末级分区数，没有模板信息时为 0 */
  filledLeaves: number
  /** 落实会导致增删信息、因而没落实的要求和原因 */
  skipped: string[]
}

/** 写入结果 */
export interface IWrittenInfo {
  /** 写入的完整路径 */
  path: string
  /** 写入路径的性质：覆盖 / 创建 */
  nature: string
}

/**
 * 模型判断：生成内容模板
 * 写入内容自带骨架（章节标题、段落等）就取它的结构；否则按内容推导类型，再按该类型的常见结构推导骨架。
 * 推导时先看项目里同类型文件怎么写，没有可参考的再查网络；类型也推不出来时返回 undefined
 */
declare function deriveContentSkeleton(content: string): Promise<string | undefined>

/** 模型判断：从参考模板里提取要求、标题或段落说明、示例，生成模板信息，并只保留纯粹的骨架 */
declare function parseTemplate(template: string): Promise<IParsedTemplateInfo>

/**
 * 模型判断：按场景生成文件内容
 * - 两份骨架都有：借模板信息的标题说明与语义合并两份骨架，同一概念的分区以参考模板的标题为准，参考模板没有的概念用内容模板的分区补位；
 *   再对齐细度，参考模板更细处把内容拆进更细的分区，内容模板更细处保留其子分区；最后按语义填入
 * - 只有内容模板：以它为骨架，把写入内容按语义填入
 * - 只有参考模板：以它为骨架，把写入内容按语义拆进各分区；拆不进的按语义拟标题扩展进骨架，拟不出标题的归入末尾与最外层同级的「无归属」分区
 * 最后按要求列表与模板信息里的要求编排分区顺序。
 * 内容不增不减，只改组织形式（排版、归类、顺序、拆合，以及拆分后为通顺所需的衔接措辞），顶级标题不在信息之列；删除没有内容的分区；
 * 逐条落实要求，落实某条会导致增删信息时不落实，写进 skipped
 */
declare function composeContent(params: IComposeParamsInfo): Promise<IComposedInfo>

/** 模型判断：按项目目录结构定出产物落点目录，有匹配的选匹配度最高的，没有就生成一个新目录名 */
declare function pickOutputDir(text: string): Promise<string>

/** 读取写入内容：每段都可能是路径，逐段按 resolveParam 读取，给多段时按顺序合并；全部读不到返回 undefined */
declare function resolveContent(content: string | string[]): Promise<string | undefined>

/** 产物落点是不是合法路径值：路径正则匹配，可以是目录或者文件 */
declare function isLegalPath(output: string): boolean

/**
 * 产物落点可不可写，只检查不读内容也不写入
 * - 路径不存在：向上找到最近的存在的目录，最多到根目录，找不到或没有写权限都不可写
 * - 路径存在且是文件：看文件有没有写权限
 * - 路径存在且是目录：看目录有没有写权限
 */
declare function canWrite(output: string): Promise<boolean>

/**
 * 模板匹配闸门：有内容的分区不到模板信息最末级分区总数的一半就不通过
 * 分子分母都只数模板信息里的最末级分区：补位分区、内容自带的子分区、扩展分区与「无归属」都不计
 */
declare function passTemplateGate(filledLeaves: number, info: TTemplateInfo): boolean

/** 产物落点是不是文件路径：存在时看实际类型，不存在时看有没有扩展名 */
declare function isFileOutput(output: string): Promise<boolean>

/**
 * 目录下文件名生成规则，确定不了文件名时返回 undefined
 * 1. 定基名：取文件内容的顶级标题；没有就按内容推导一个标题（模型判断），推导不出返回 undefined
 * 2. 定文件名：基名 + 扩展名，必须是当前系统的合法文件名
 * 3. 避重名：目录已存在时与目录下已有文件比对，撞名在基名后拼 _yyyyMMddHHmmss，仍撞名再拼 _<序号>，序号从 2 起递增直到不撞名；目录不存在时跳过
 */
declare function fileNameIn(dir: string, text: string): Promise<string | undefined>

/**
 * 写入文件：一次写入落盘全部内容，不分多次追加，分多次写一旦中途失败，落点会留下缺整节的半截文件
 * 文件已存在就直接全内容覆盖，不删除原文件新建、不在原内容前后追加；不存在就先创建路径中不存在的目录，再新建文件写入；失败时抛错
 */
declare function writeContent(path: string, text: string): Promise<IWrittenInfo>

// 未写入时的返回
const notWritten = (reason: string): IWriteFileResultInfo => ({ status: EWriteFileStatus.NOT_WRITTEN, reason })

/** 写入文件 */
const writeFile = async (params: IWriteFileParamsInfo): Promise<IWriteFileResultInfo> => {
  // 1. 验证参数：写入内容、参考模板、要求是路径就先读内容，读不到按没给处理；读过之后后续不再重复读取
  const content = await resolveContent(params.content)
  const template = await resolveParam(params.template)
  const requirements = await resolveParam(params.requirements)
  if (!content) return notWritten('验证参数：写入内容为空')
  // 产物落点只做合法性和可写性检查，不合法按没给处理
  const output = params.output && isLegalPath(params.output) ? params.output : undefined
  if (output && !(await canWrite(output))) return notWritten('验证参数：产物落点不可写')

  // 2. 生成文件内容需要的参数
  const contentSkeleton = await deriveContentSkeleton(content)
  const parsed = template ? await parseTemplate(template) : undefined
  const requirementList = requirements ? await parseRequirements(requirements) : []

  // 3. 生成文件内容：两份骨架都没有时无匹配模板；有模板信息时过模板匹配闸门，只有内容模板时闸门的分母不存在，不过闸门
  if (!contentSkeleton && !parsed) return notWritten('生成文件内容：无匹配模板')
  const composed = await composeContent({
    content,
    contentSkeleton,
    templateSkeleton: parsed?.skeleton,
    templateInfo: parsed?.info,
    requirements: requirementList,
  })
  if (parsed && !passTemplateGate(composed.filledLeaves, parsed.info)) return notWritten('生成文件内容：模板不匹配')

  // 4. 生成写入路径：产物落点是文件就用它；是目录或没给时定出目录，再按目录下文件名生成规则拼出路径
  const natures: string[] = []
  let path: string
  if (output && (await isFileOutput(output))) {
    path = output
  } else {
    // 没给产物落点时按项目目录结构定出目录，这里只定目录名，目录在第 5 步创建
    const dir = output ?? (await pickOutputDir(composed.text))
    if (!output) natures.push('推导目录')
    const name = await fileNameIn(dir, composed.text)
    if (!name) return notWritten('生成写入路径：无法确定文件名')
    path = `${dir}/${name}`
  }

  // 5. 写入文件
  let written: IWrittenInfo
  try {
    written = await writeContent(path, composed.text)
  } catch (e) {
    // 上面步骤没处理到的异常：写入被中断标被中断，其余标未写入并写清是什么异常
    if (isInterrupted(e)) return { status: EWriteFileStatus.INTERRUPTED, reason: '写入文件：写入被中断' }
    return notWritten(`写入文件：${(e as Error).message}`)
  }

  return {
    status: EWriteFileStatus.WRITTEN,
    path: written.path,
    model: getModelInfo(ESkillName.WRITE_FILE),
    // 写入路径的性质和没落实的要求，不超过 200 字符
    description: [...natures, written.nature, ...composed.skipped].join('；').slice(0, 200),
  }
}

export default writeFile
