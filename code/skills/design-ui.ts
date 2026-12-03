/** UI 设计技能，出设计稿，和用户边看边调，确认可用才返回；工具用聊 UI 方案时定下的，没定就先和用户定 */

import { ISkillResult } from '../types/skill'
import {
  EDesignMode,
  EDesignStatus,
  IDesignInfo,
  IDesignItem,
  IDesignUiResult,
  IDraftItem,
  IOutOfScopeAdjustmentItem,
  TConfirmReplyItem,
  TToolUnavailableReply,
} from '../types/design-ui'
import { applyRuleList, generateSkillResult, parseRuleList, resolveFileContent } from './common'

/** 工具和交付方式的拟定做法，工具用不了、调用者要换又没指定时也用它 */
const DEFAULT_TOOL = 'HTML 页面'

/** 模型执行：「内容」没有内容时，就近从上下文和历史对话中提取出设计稿相关的内容；提取不到时返回 undefined */
declare function extractDesignContentFromContext(): string | undefined

/**
 * 模型执行：询问调用者设计稿相关内容，等待回复
 * @returns 调用者回复的内容，按入参形式读取：文件路径或内容，可以有多个
 */
declare function askDesignContent(): Promise<string | string[]>

/** 模型判断：「内容」里带了已有设计稿的位置和要改的地方 → 改稿，其余 → 新出 */
declare function detectDesignMode(content: string): EDesignMode

/**
 * 模型执行：改稿时读出已有设计稿用的工具和交付方式、所在的位置，这次沿用它们
 * @param content 带了已有设计稿位置的「内容」
 */
declare function readExistingDesign(content: string): { tool: string; location: string }

/**
 * 模型执行：取一项出稿信息。先从「内容」「要求」里取，取不到再从就近上下文和历史对话里取
 * @param key 哪一项出稿信息
 * @param mode 出稿方式；改稿时页面只取受影响的
 * @param content 「内容」
 * @param rules_content 「要求」读到的内容，没给或读不到时为 undefined
 * @returns 取到的值；都取不到时为 undefined
 */
declare function pickDesignInfo<K extends keyof IDesignInfo>(
  key: K,
  mode: EDesignMode,
  content: string,
  rules_content: string | undefined,
): IDesignInfo[K] | undefined

/**
 * 模型执行：取不到的出稿信息按拟定做法定
 *  - 页面和状态：从「内容」涉及的功能点和项目现有页面推；改稿时只推受影响的页面
 *  - 参考页：从项目现有页面里找和这次页面同类或相邻的
 *  - 代表页：按「代表页」的定义选，写明选它的原因
 *  - 位置：按项目目录结构定一个项目内的位置
 * @param key 哪一项出稿信息；工具和交付方式的拟定值固定为 DEFAULT_TOOL，不走这里
 * @param mode 出稿方式
 * @param content 「内容」
 * @param info 已经定下的出稿信息，代表页要在已定的页面里选
 * @returns 拟定的值和原因
 */
declare function draftDesignInfo<K extends keyof IDesignInfo>(key: K, mode: EDesignMode, content: string, info: Partial<IDesignInfo>): IDraftItem<K>

/** 模型判断：项目里有没有可以参考的现有页面 */
declare function hasReferablePage(): boolean

/** 模型判断：用这个工具出的设计稿是不是本地文件 */
declare function isLocalDesign(tool: string): boolean

/**
 * 模型执行：把「拟定清单」一次列出来向调用者发起批准并等待回复，批准后才返回
 * @param draft_list 拟定清单
 * @returns 批准后的拟定清单，调用者改了的项是改后的值
 */
declare function requestDraftApproval(draft_list: IDraftItem[]): Promise<IDraftItem[]>

/** 模型判断：定下的工具在当前环境用不用得了；用不了时带上原因 */
declare function checkToolAvailable(tool: string): { available: boolean; reason?: string }

/** 模型执行：告知调用者工具用不了的原因，询问换一种工具还是停下，等待回复 */
declare function askToolUnavailable(tool: string, reason?: string): Promise<TToolUnavailableReply>

/**
 * 模型执行：出第一批之前读「参考页」和项目里的组件库、样式变量，各批设计稿的取值和组件形态都照它们来
 * @param reference_page 参考页；为 null 时只读组件库和样式变量
 * @returns 出稿依据
 */
declare function readDesignBasis(reference_page: string | null): string

/** 模型判断：「内容」和「参考页」定不下「代表页」的整体布局、有两种以上都说得通的做法 */
declare function hasOpenLayout(content: string, representative_page: string, basis: string): boolean

/**
 * 模型执行：先用文字讲两到三个方向，每个方向写清布局思路和取舍，让调用者选并等待回复
 * @returns 调用者选定的方向
 */
declare function askDirection(content: string, representative_page: string, basis: string): Promise<string>

/**
 * 模型执行：新出时，代表页以外的页面按关联分批，同一条操作路径上的页面放一批，按路径的先后排
 * @param pages 代表页以外的页面
 * @param content 「内容」
 * @returns 各批的页面，按出稿先后排
 */
declare function groupByOperationPath(pages: string[], content: string): string[][]

/**
 * 模型执行：做稿。按「设计稿」的定义出这些页面和各自的「页面状态」：静态的高保真页面稿，每个页面一张，要出的页面状态并排摆在同一张稿里
 *  - 新出按出稿依据和选定的方向出；改稿在已有设计稿上改
 *  - 调用者在前面的批次里对这些页面提过的调整，做稿时一起用上
 *  - 出完把每个页面的位置（文件路径或链接）写进 location
 * @param items 这一批要出的页面
 * @param info 出稿信息
 * @param basis 出稿依据
 * @param adjustments 调用者对这些还没出稿的页面提过的调整，按页面；没有时为空
 * @param direction 选定的方向，没有定方向时不传
 * @returns 改稿时每个页面在已有设计稿上改了哪几处，按页面；新出时为空
 */
declare function makeDesign(
  items: IDesignItem[],
  info: IDesignInfo,
  basis: string,
  adjustments: Map<string, string[]>,
  direction?: string,
): Map<string, string[]>

/** 模型执行：照调整或者自行定下的内容改这个页面的设计稿 */
declare function reviseDesign(item: IDesignItem, changes: string[], basis: string): void

/** 环境判断：环境里有没有能把设计稿渲染出来并截图的手段 */
declare function canRenderAndScreenshot(): boolean

/** 模型执行：自查，先看一遍设计稿，修掉查得出来的问题：内容溢出或被截断、文案和「内容」不一致、「页面状态」缺漏 */
declare function selfCheckDesign(items: IDesignItem[], content: string): void

/**
 * 模型执行：给调用者看。给出设计稿的位置和打开方式，环境允许时直接打开；说明这一批出了哪些页面和状态
 * @param items 这次给调用者看的页面
 * @param self_checked 有没有自查；没有时说明没有自查
 * @param changes 改过的稿改了哪几处，按页面；新出的第一次给调用者看时为空，改稿的第一次是在已有设计稿上改的地方
 */
declare function presentDesign(items: IDesignItem[], self_checked: boolean, changes: Map<string, string[]>): void

/**
 * 模型执行：向调用者提问发起确认并等待回复，把回复解读成明确的表态
 * @param items 待确认的页面
 * @returns 回复里明确的表态，按回复的先后；没有明确表态（「继续」「嗯」）或者没有回答时为空数组
 */
declare function askConfirmation(items: IDesignItem[]): Promise<TConfirmReplyItem[]>

/**
 * 模型判断：这条调整是不是「超出内容的调整」：改掉了「内容」里已定的交互方式、业务逻辑或功能范围，或者是「内容」里没有的新功能；
 * 只改变长相、在设计稿看得全的（位置、间距、颜色、文案措辞）不算；拿不准算不算的按算处理
 * @returns 算的话返回这一条，原来怎么定、现在怎么定；「内容」里没有的新增项原来怎么定写「无」；不算时返回 undefined
 */
declare function judgeOutOfScope(page: string, adjustment: string, content: string): IOutOfScopeAdjustmentItem | undefined

/**
 * 模型执行：调用者确认时交回来定的内容，自行定下来
 * @returns decision 自行定下的内容；need_revise 定下的内容要不要改稿
 */
declare function decideHandedBack(page: string, content: string, basis: string): { decision: string; need_revise: boolean }

/**
 * 定出稿信息：五项出稿信息先取，取不到的按拟定做法定，存入「拟定清单」
 *  - 改稿：工具和交付方式、位置沿用已有设计稿的，参考页就是已有设计稿，都不进拟定清单；页面只取受影响的；不定代表页
 *  - 设计稿不是本地文件 → 不定位置
 *  - 项目里没有可参考的页面 → 参考页记为无，不进拟定清单
 *  - 只有一个页面 → 它就是代表页，不进拟定清单
 * @param mode 出稿方式
 * @param content 「内容」
 * @param rules_content 「要求」读到的内容
 * @param draft_list 拟定清单，拟定出来的项原地存入
 * @returns 定下的出稿信息，拟定的项是拟定值，等批准后再按批准结果更新
 */
function settleDesignInfo(mode: EDesignMode, content: string, rules_content: string | undefined, draft_list: IDraftItem[]): IDesignInfo {
  const info: Partial<IDesignInfo> = {}
  const pick = <K extends keyof IDesignInfo>(key: K) => pickDesignInfo(key, mode, content, rules_content)
  const draft = <K extends keyof IDesignInfo>(item: IDraftItem<K>) => {
    draft_list.push(item)
    return item.value
  }
  if (mode === EDesignMode.REVISE) {
    const existing = readExistingDesign(content)
    info.tool = existing.tool
    info.location = existing.location
    info.reference_page = existing.location
    info.pages = pick('pages') ?? draft(draftDesignInfo('pages', mode, content, info))
    return info as IDesignInfo
  }
  info.tool = pick('tool') ?? draft({ key: 'tool', value: DEFAULT_TOOL })
  info.pages = pick('pages') ?? draft(draftDesignInfo('pages', mode, content, info))
  const reference_page = pick('reference_page')
  info.reference_page =
    reference_page !== undefined ? reference_page : hasReferablePage() ? draft(draftDesignInfo('reference_page', mode, content, info)) : null
  info.representative_page =
    info.pages.length === 1 ? info.pages[0].page : (pick('representative_page') ?? draft(draftDesignInfo('representative_page', mode, content, info)))
  if (isLocalDesign(info.tool)) info.location = pick('location') ?? draft(draftDesignInfo('location', mode, content, info))
  return info as IDesignInfo
}

/**
 * 按内容出设计稿，给调用者看并按反馈调整，直到要出的页面都确认可用
 * 1、【准备】读「内容」「要求」，合并规则列表并生效；「内容」读不到中断，没有内容先从上下文提取、再问调用者；确定出稿方式
 * 2、【定出稿信息】取不到的出稿信息进拟定清单，一次批准；工具用不了问换还是停；按页面和状态建设计稿清单，都记未出
 * 3、【出稿和确认】读出稿依据，新出先定方向再出代表页、其余按操作路径分批，改稿受影响的页面一批；每批做稿、自查、给调用者看、确认四步走完再出下一批
 * 4、【返回】中断，或者设计稿清单里没有未出、待确认的页面时返回；正常等待答复时不返回
 * @mark 这里说明一下，代码逻辑是体现一个事件的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，正文中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param content 要出什么设计稿：需求、UI 方案结论、一句诉求都行；要改设计稿时带上设计稿的位置和要改的地方；文件路径或内容，可以给多个
 * @param rules 要求，文件路径或内容，可以给多个；读不到按没给处理
 * @returns 没有中断并且设计稿清单里有已确认的页面时成功；结果数据带工具和交付方式、设计稿清单、超出内容的调整
 */
export default async function designUi(content?: string | string[], rules?: string | string[]): Promise<ISkillResult<IDesignUiResult>> {
  // 异常列表
  const errors: string[] = []
  // 确认时交回来、自行定下的内容，写进补充
  const self_decided: string[] = []

  /**
   * 生成返回结果：中断时在原因最前面写明步骤和原因，异常列表有内容时一并返回；确认过的设计稿本身就是依据，不另附描述设计稿长相的文字要点
   * @param data 结果数据，【准备】或【定出稿信息】阶段中断时为空对象
   * @param step 中断在哪一步，没有中断时不传
   * @param cause 中断的原因，原因已经存进异常列表时不传
   */
  function finish(data: IDesignUiResult, step?: string, cause?: string): ISkillResult<IDesignUiResult> {
    const reasons = [...errors]
    if (step) reasons.unshift(`【${step}】中断${cause ? '：' + cause : ''}`)
    const success = !step && Boolean(data.design_list?.some((item) => item.status === EDesignStatus.CONFIRMED))
    const result = generateSkillResult(data, success, reasons.join('\n') || undefined)
    if (self_decided.length) result.extra = { ...(result.extra as object | undefined), self_decided }
    return result
  }

  // 1、【准备】读「内容」「要求」：不存在、不是文件、没有读权限、内容为空的算读不到，异常存入异常列表，多个值按顺序拼成一份
  const rules_read = resolveFileContent(rules, { strict_file: true })
  errors.push(...rules_read.errors)
  const content_read = resolveFileContent(content, { strict_file: true })
  errors.push(...content_read.errors)
  // 读完就合并规则列表：「要求」读不到按没给处理；「内容」是要出稿的事本身，不从中提取要求；规则没有说到的，不扩大出稿范围、不改默认做法
  const { rule_list, errors: rule_errors } = parseRuleList(rules_read.content)
  errors.push(...rule_errors)
  applyRuleList(rule_list, errors)
  if (content_read.errors.length) return finish({}, '准备', '读取内容异常')

  let design_content = content_read.content ?? extractDesignContentFromContext()
  // 提取不到就问调用者，回复是空的继续等回复
  while (!design_content) {
    const reply_read = resolveFileContent(await askDesignContent(), { strict_file: true })
    errors.push(...reply_read.errors)
    if (reply_read.errors.length) return finish({}, '准备', '读取内容异常')
    design_content = reply_read.content
  }
  const mode = detectDesignMode(design_content)

  // 2、【定出稿信息】拟定清单不为空 → 一次列出来发起批准，调用者改了的项按改后的用，批准后才出稿
  const draft_list: IDraftItem[] = []
  const info = settleDesignInfo(mode, design_content, rules_read.content, draft_list)
  if (draft_list.length) {
    for (const item of await requestDraftApproval(draft_list)) Object.assign(info, { [item.key]: item.value })
  }
  // 定下的工具用不了：换 → 用调用者指定的工具，没指定就用 HTML 页面；停下 → 中断
  const tool_check = checkToolAvailable(info.tool)
  if (!tool_check.available) {
    const reply = await askToolUnavailable(info.tool, tool_check.reason)
    if (reply.action === 'stop') {
      errors.push(`${info.tool}不可用`)
      return finish({}, '定出稿信息')
    }
    info.tool = reply.tool || DEFAULT_TOOL
  }
  const design_list: IDesignItem[] = info.pages.map(({ page, page_states }) => ({ page, page_states, status: EDesignStatus.NOT_STARTED }))
  const out_of_scope_list: IOutOfScopeAdjustmentItem[] = []
  const findItem = (page: string) => design_list.find((item) => item.page === page)
  const buildResult = (): IDesignUiResult => ({
    tool_and_delivery: info.tool,
    design_list,
    ...(out_of_scope_list.length ? { out_of_scope_adjustment_list: out_of_scope_list } : {}),
  })

  // 3、【出稿和确认】出第一批之前读出稿依据；新出先定方向，代表页单独一批，其余按操作路径分批；改稿受影响的页面一批
  const basis = readDesignBasis(info.reference_page)
  let direction: string | undefined
  let batches: string[][]
  if (mode === EDesignMode.REVISE) {
    batches = [design_list.map((item) => item.page)]
  } else {
    const representative_page = info.representative_page!
    if (info.reference_page === null || hasOpenLayout(design_content, representative_page, basis)) {
      direction = await askDirection(design_content, representative_page, basis)
    }
    const rest = design_list.filter((item) => item.page !== representative_page).map((item) => item.page)
    batches = [[representative_page], ...groupByOperationPath(rest, design_content)]
  }

  // 调用者对还没出稿的页面提的调整，按页面先记下，轮到那一页做稿时一起用上
  const queued_adjustments = new Map<string, string[]>()

  for (const batch of batches) {
    // 前面的批次里调用者表示剩下的页面不用出，这一批的页面已经记了不出
    const review = batch.map(findItem).filter((item): item is IDesignItem => item?.status === EDesignStatus.NOT_STARTED)
    if (!review.length) continue
    // 3.1 做稿：改稿时回传的改动作为第一次给调用者看时说明的改了哪几处
    const adjustments = new Map(review.filter((item) => queued_adjustments.has(item.page)).map((item) => [item.page, queued_adjustments.get(item.page)!]))
    let changes = makeDesign(review, info, basis, adjustments, direction)
    for (const page of adjustments.keys()) queued_adjustments.delete(page)
    let checking = review
    while (true) {
      // 3.2 自查：没有渲染并截图的手段就不自查，给调用者看时说明
      const self_checked = canRenderAndScreenshot()
      if (self_checked) selfCheckDesign(checking, design_content)
      // 3.3 给调用者看，这一批记待确认
      for (const item of review) if (item.status === EDesignStatus.NOT_STARTED) item.status = EDesignStatus.PENDING
      presentDesign(
        review.filter((item) => item.status === EDesignStatus.PENDING),
        self_checked,
        changes,
      )
      // 3.4 确认：要改稿的页面和改法，按页面
      const revisions = new Map<string, string[]>()
      while (!revisions.size && review.some((item) => item.status === EDesignStatus.PENDING)) {
        const reply = await askConfirmation(review.filter((item) => item.status === EDesignStatus.PENDING))
        // 没有明确表态或者没有回答，不算确认，再次发起确认
        if (!reply.length) continue
        // 明确确认可用，或者确认的同时把某些内容交回来定 → 这一批先记已确认；之后被调整或交回的内容要改稿的页面再改回待确认
        if (reply.some((item) => item.kind === 'confirm' || item.kind === 'hand_back')) {
          for (const entry of review) if (entry.status === EDesignStatus.PENDING) entry.status = EDesignStatus.CONFIRMED
        }
        for (const item of reply) {
          if (item.kind === 'stop') {
            errors.push('调用者要求停下')
            return finish(buildResult(), '出稿和确认')
          }
          if (item.kind === 'confirm') continue
          if (item.kind === 'drop_rest') {
            for (const entry of design_list) if (entry.status === EDesignStatus.NOT_STARTED) entry.status = EDesignStatus.DROPPED
          } else if (item.kind === 'drop') {
            const target = findItem(item.page)
            if (target) target.status = EDesignStatus.DROPPED
          } else {
            let change = item.content
            if (item.kind === 'adjust') {
              // 照调整改稿，属于超出内容的调整的存入超出调整列表；调整不限次数
              const out_of_scope = judgeOutOfScope(item.page, item.content, design_content)
              if (out_of_scope) out_of_scope_list.push(out_of_scope)
            } else {
              // 交回来定的内容自行定下，写进补充，不存入超出调整列表；不用改稿的，这一页随这一批记已确认
              const { decision, need_revise } = decideHandedBack(item.page, item.content, basis)
              self_decided.push(`${item.page}：${decision}`)
              if (!need_revise) continue
              change = decision
            }
            const target = findItem(item.page)
            if (!target || target.status === EDesignStatus.DROPPED) continue
            // 还没出稿的页面，调整先记下，轮到这一页做稿时用上
            if (target.status === EDesignStatus.NOT_STARTED) {
              queued_adjustments.set(target.page, [...(queued_adjustments.get(target.page) ?? []), change])
              continue
            }
            // 已确认的页面又提了调整，这一页改回待确认，改完重新确认这一页
            target.status = EDesignStatus.PENDING
            if (!review.includes(target)) review.push(target)
            revisions.set(target.page, [...(revisions.get(target.page) ?? []), change])
          }
        }
      }
      // 这一批没有要改的、也没有待确认的，出下一批
      if (!revisions.size) break
      // 改完回到 3.2
      for (const [page, page_changes] of revisions) reviseDesign(findItem(page)!, page_changes, basis)
      checking = [...revisions.keys()].map((page) => findItem(page)!)
      changes = revisions
    }
  }

  // 4、【返回】设计稿清单里没有未出、待确认的页面，不再另做整体确认
  return finish(buildResult())
}
