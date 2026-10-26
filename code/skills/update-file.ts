/** 更新文件技能，按改动内容修改已有文档 */
import { ISkillResult } from '../types/skill'
import {
  EChangeAction,
  EInsertPosition,
  ELocatedType,
  EUpdateFileStatus,
  IChangeItem,
  IHandledChangeItem,
  ILocatedChangeItem,
  IUpdateFileResult,
} from '../types/operate-file'
import { generateSkillResult, isLegalFilePath, isInterrupted, parseRuleList, resolveFileContent, writeFileContent, canWrite } from './common'

/**
 * 从改动文本中识别获取下一批改动项文本列表，找到文本末尾都没有则返回空，依赖大模型文本识别理解能力
 * @param change_content 改动内容文本
 * @param start_at 从哪个位置开始往下找，默认0表示从头开始
 * @returns 返回改动项结果数据：
 *          - contents: 当前位置后文本中的一批需要改动项的内容
 *          - position：读取到的位置，下次从这个位置开始读
 */
declare function getNextChangeItems(change_content: string, start_at?: number): { contents: string[]; position: number }

/**
 * 依赖大模型文本识别解析能力，解析改动内容，分解出：改动对象(locator)、改动类型(action)、改动目标(content)和目标相对对象的位置(position)；
 * 解析不出action或者无法定位改动对象locator则返回undefined；
 * @param item_content 从getNextChangeItems函数获取的结果数组中单个元素项
 * @returns 返回解析的结果，一次可能对同一个内容解析出多个动作，只取最高优先级行为
 */
declare function parseChangeContent(item_content: string): IChangeItem | undefined

/**
 * 解析改动内容生成改动条目：
 *  - 类似链表next往下查直到识别不出需要改动的内容，代码上要识别+循环等等操作（其实用人的视角看就明白了：看一遍文字总结出然后继续往下看）
 *  - 处理改动项文本获取信息；根据内容分解出；改动对象、改动类型、改动目标和目标相对对象的位置
 *  - 缺改动对象或缺动作的部分不构成条目，原样放进 rejected
 *  - 动作具备优先级和条目唯一性， 替换 > 新增 > 删除,出现判定多个动作时，用最高优先级
 * @param change_content 改动内容
 * @returns - items:结构化的改动条目，存改动对象，改动类型，改动目标和添加内容是前置还是后置等信息
 *          - rejected: 缺改动对象或缺动作、构不成条目的原文
 */
function resolveChangeContent(change_content: string): { items: IChangeItem[]; rejected: string[] } {
  // 从文本开头获取改动项文本
  let { contents, position } = getNextChangeItems(change_content)
  const items: IChangeItem[] = []
  const rejected: string[] = []
  while (contents.length > 0) {
    // 循环改动项数组生成改动项信息
    for (const content of contents) {
      const change_item = parseChangeContent(content)
      if (change_item) items.push(change_item)
      else rejected.push(content)
    }
    // 获取下一轮改动
    ;({ contents, position } = getNextChangeItems(change_content, position))
  }
  return { items, rejected }
}

/**
 * 模型判断：从要求列表里找出适用于这条定位条目的要求规则
 *          - 先去要求列表找到匹配的要求列表matched_rules
 *          - 把matched_rules写入定位条目的rules上
 *          - 根据matched_rules重写content字段的内容
 * @param item 已经定位好range的条目
 * @param request_list 要求列表
 * @returns 携带更改规则的条目
 */
declare function injectMatchRules(item: ILocatedChangeItem, request_list: string[]): ILocatedChangeItem

/**
 * 模型判断：在改动前的目标文件内容上，定位改动条目涉及的各处内容生成新的定位条目，无关的不返回；
 *  - 每处根据条目信息重新计算：改动范围range、改动对象locator、改动目标content和条目关系related_type
 *  - 点名要动的：命中hit关系的动作action和插入位置position沿用这条改动条目
 *  - 判定和这个条目有关联变化related或判不准unsure的，生成新的定位条目推入结果数组
 *  - 会因这条改动失效或自相矛盾的：废掉的删掉delete，还在、只是要跟着改的替换成新的replace，需要新增的新增insert；新内容只能根据改动内容或目标文件里已有的计算出
 *  - 判不准算哪一种关系的：照样返回，关联类型标不确定，行为action字段和原条目（item参数）保持一致，
 * @param text 改动前的目标文件内容
 * @param item 改动条目
 * @returns 定位到的各处改动，每处一条，带区间、关联类型；如果没有定位到任何数据，则返回空数组[]
 */
declare function locateChange(text: string, item: IChangeItem): ILocatedChangeItem[]

/**
 * 把全部改动条目定位完，定位都在改动前的内容上做，免得前面改完后面就定不准了
 * @param text 改动前的目标文件内容
 * @param items 改动条目
 * @param request_list 要求列表
 * @returns - located_items: 定位到的各处改动
 *          - unlocated_items: 没有定位到改动的条目
 *          - unsure_items: 定位到的不确定要改的条目
 */
function locateChangeItems(
  text: string,
  items: IChangeItem[],
  request_list: string[],
): { located_items: ILocatedChangeItem[]; unsure_items: ILocatedChangeItem[]; unlocated_items: IChangeItem[] } {
  // 定位到要改的条目
  const located_items: ILocatedChangeItem[] = []
  // 不确定的条目不执行更新
  const unsure_items: ILocatedChangeItem[] = []
  //没有定位到的条目
  const unlocated_items: IChangeItem[] = []
  for (const item of items) {
    const locate_items = locateChange(text, item)
    // 没定位到，存入unlocated_items
    if (!locate_items.length) {
      unlocated_items.push(item)
      continue // 跳过本次循环
    }
    for (const loc_item of locate_items) {
      if (loc_item.related_type === ELocatedType.UNSURE)
        // 不确定
        unsure_items.push(loc_item)
      else
        // 写入规则
        located_items.push(injectMatchRules(loc_item, request_list))
    }
  }
  return { located_items, unsure_items, unlocated_items }
}

/**
 * 模型判断：对同一处改动存在多个条目时，只能采纳合适的条目，按照以下规则获取：
 *  - 按照优先级最高最高的关联类型related_type处理：hit > related
 *  - 关联类型一样时，按优先级最高的动作action处理：替换 > 新增 > 删除
 *  - 动作和关系都相同时按理解取最符合改动内容和要求的条目
 * @param located_items 定位到的各处改动，区间都在改动前的目标文件内容上
 * @returns 处理后的改动：采纳的的标已改，change:true，不采纳的标未改并写原因reason；最后将改动条目列表按照改动范围倒序排序返回
 *          - 倒序排序处理条目的时候从后往前处理，不影响位置
 */
declare function resolveConflicts(located_items: ILocatedChangeItem[]): IHandledChangeItem[]

/**
 * 按动作算出一段区间改成什么
 * @param original 区间里的原内容
 * @param located_item 需要改动的定位条目
 * @returns 替换时是对应内容，新增时是对应内容拼在原内容之前或之后，删除时为空字符串
 */
function getRangeContent(original: string, located_item: ILocatedChangeItem): string {
  const { action, content = '', position } = located_item
  if (action === EChangeAction.REPLACE) return content
  if (action === EChangeAction.INSERT) return position === EInsertPosition.BEFORE ? content + original : original + content
  return ''
}

/**
 * 把改动落到目标文件上：只改这几处，其余部分一个字节都不动
 * 从后往前替换，后面的改动不会挪动前面区间的位置
 * @param target 目标文件路径
 * @param text 改动前的目标文件内容
 * @param resolved_items 要落到文件上的改动,已经根据范围排好序和过滤掉冲突改动
 * @throws 写入失败时抛出异常
 */
function writeChanges(target: string, text: string, resolved_items: IHandledChangeItem[]): void {
  const next_content = resolved_items.reduce((result, item) => {
    if (item.changed) {
      // 需要改的
      const [start, end] = item.range
      return result.slice(0, start) + getRangeContent(result.slice(start, end), item) + result.slice(end)
    }
    return result
  }, text)
  writeFileContent(target, next_content)
}

/**
 * 更新文件函数：Agent根据需要做的调整和要求更新指定文件
 * @mark 这里说明一下，代码逻辑是体现一个事件的的执行逻辑，真实的agent模型的思考、调用和执行的方式会有所不同，文档中应该是从代码的逻辑中总结出的符合模型执行逻辑的内容，而不是照搬逻辑
 * @param target 需要操作的文件路径，必传，不是有效路径时不更新
 * @param changes 改动内容，必传；可以是文件路径或者内容列表
 * @param requests 要求：对改动的要求；可以是文件路径或者内容列表
 * @returns 返回是否执行成功；结果数据里有更新状态、各处改动的处理结果和没能构成条目的原文
 */
export default async function updateFile(target: string, changes: string | string[], requests?: string | string[]): Promise<ISkillResult<IUpdateFileResult>> {
  const res: IUpdateFileResult = { status: EUpdateFileStatus.NOT_UPDATED }
  // 获取目标文件内容：目标文件只能是路径，不是路径时不能当成内容用
  let { content: target_file_content, errors } = isLegalFilePath(target)
    ? resolveFileContent(target)
    : { content: undefined, errors: ['需要操作的文件路径无效'] }
  if (errors.length > 0) {
    // 此处有异常则阻塞后续执行，标记状态为false
    return generateSkillResult(res, false, errors.join('\n') || undefined)
  }
  if (!canWrite(target)) {
    // 没有写入操作阻塞后续执行，标记状态为false
    errors.push('需要操作的文件没有写入权限')
    return generateSkillResult(res, false, errors.join('\n') || undefined)
  }
  // 是否成功标记，写入失败时才会标记为false，匹配不带改动内容或者没有改动内容都不影响结果
  let success = true
  // 失败理由数据
  let reasons: string | undefined
  // 如果文件拆解出来没有值，那么就是可以理解成匹配需要插入的条目
  if (target_file_content === undefined || target_file_content === null) target_file_content = ''
  // 获取改动内容
  const { content: change_content = '', errors: change_errors } = resolveFileContent(changes)
  // 解析改动内容
  const { items: change_items, rejected: un_change_list } = resolveChangeContent(change_content)
  // 改动内容读不到时，把读取异常一起写进原因
  if (!change_items.length) reasons = ['没有需要改动的内容', ...change_errors].join('\n')
  else {
    // 获取要求列表
    const request_list = parseRuleList(requests)
    // 先把全部条目定位完再处理
    const { located_items, unlocated_items, unsure_items } = locateChangeItems(target_file_content, change_items, request_list)
    // 有对同一处内容的多个条目按照规则只获取符合的条目
    const resolved_items = resolveConflicts(located_items)
    if (resolved_items.length > 0) {
      // 需要更新则处理
      try {
        // 开始写文件
        writeChanges(target, target_file_content, resolved_items)
        // 更新状态
        res.status = EUpdateFileStatus.UPDATED
        // 标记成功
        success = true
      } catch (err) {
        if (isInterrupted(err)) res.status = EUpdateFileStatus.INTERRUPTED
        reasons = (err as Error).message
        // 标记失败
        success = false
      }
    }
    // 组装结果数据
    res.resolved_items = resolved_items // 需要写入的条目
    res.unlocated_items = unlocated_items // 没有找到匹配内容的条目
    res.unsure_items = unsure_items // 不确定是否有关联的条目
    if (un_change_list.length) {
      res.un_change_list = un_change_list // 不触发改动的内容
    }
  }
  return generateSkillResult(res, success, reasons || undefined)
}
