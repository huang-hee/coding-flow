#!/usr/bin/env python3
"""Generate editable logic maps and flowcharts for the shared skills."""

from __future__ import annotations

import os
import sys
from pathlib import Path


KIT_ROOT = Path(os.environ.get('DIAGRAM_KIT_ROOT', Path.home() / '.agents/skills/diagram-kit'))
sys.path.insert(0, str(KIT_ROOT / 'scripts'))

from drawio_kit import Diagram, wrap_lines  # noqa: E402


OUT = Path(__file__).resolve().parent

MAPS = {
    'flow-switch-branch': {
        'title': 'flow-switch-branch 逻辑地图',
        'subtitle': '目标状态决定切换或新建；来源只用于新建，异常与实际切换结果分开返回',
        'core': ('目标分支的可用状态', '当前 · 本地 · origin · 远端不可达'),
        'input': ('输入与新建来源', '目标必传 · 来源可选 · 要求可多份'),
        'rules': ('持续生效的规则', '要求 > 路径 > 项目 > 全局'),
        'process': ('切换或新建', '已有就切换 · 没有才确定起点'),
        'boundary': ('改动与跟随边界', '携带改动 · 保护忽略文件 · 保留已有跟随'),
        'result': ('切换结果', '已切换 / 已新建 / 未切换'),
        'notes': [
            '取当前分支时一起查 HEAD 有没有提交。当前分支就是目标 → 直接返回已切换和原因，跳过远端查询。detached HEAD 继续查目标状态。',
            '目标已有时不使用源分支，也不因领先、落后或分叉而要求先同步。',
            '无 origin 或远端不可达 → 记异常、按本地处理；本地没有目标时仍可转入新建，不可达不能描述为已确认远端没有。',
            '给定来源是无 HEAD 的当前分支 → 不查本地分支和标签；有 origin 只查远端同名分支，有就从它新建，没有、连不上或没有 origin 都在当前位置新建。',
            '其他给定来源：本地分支 → 远端分支 → 本地标签 → 拉取远端标签；都没有或标签拉取失败 → 未切换，不退回默认分支。',
            '未给来源：远端默认分支名；名称取不到才依次查 main、master，各分支先本地后远端。仍无起点且无 HEAD 才在当前位置新建。',
            '本地源分支领先、落后或分叉 → 记录差异，仍按本地新建。本地远端都有目标时才补缺失的跟随；新建目标用 --no-track。',
            '改动冲突 → 拒绝切换；保护被忽略文件，submodule 随目标提交切换、有未提交改动时拒绝、未初始化时跳过；嵌套独立仓库不跟随。',
            '实际切换或新建成功后在仓库根列文件：有 HEAD 取已跟踪净改动，无 HEAD 取全部已跟踪，再加未跟踪；按新分支忽略规则、NUL 分隔并去重。',
            '切换反馈、设置跟随提示与 echo 不进入文件清单；补跟随失败不阻断列文件。',
            '实际切换或新建成功且有 origin 时附带切换前的目标状态。失败时结果数据仅保留状态与已知目标。',
        ],
    },
    'flow-commit': {
        'title': 'flow-commit 逻辑地图',
        'subtitle': '文件清单约束提交；推送结果、origin 和默认分支共同决定可选的合并请求入口',
        'core': ('最终文件清单', '已跟踪候选 + 未跟踪 - 取消跟踪保留项'),
        'input': ('输入与范围', '路径清单 · 目标分支 · 提交信息'),
        'rules': ('持续生效的规则', '要求 > 路径 > 项目 > 全局'),
        'process': ('提交主线', '检查分支 → 整理信息 → 按路径提交'),
        'boundary': ('安全边界', '跨分支守卫 · 落后远端 · 暂存隔离'),
        'result': ('提交与推送状态', '未提交 / 已提交 / 已推送'),
        'notes': [
            '有 HEAD 取已跟踪净改动；无 HEAD 取全部已跟踪并视为新增。加入未跟踪、按范围筛选，再剔除取消跟踪保留项。',
            '当前分支游离，或当前分支尚无提交但远端已有同名分支时，提交前停止；切换目标须先确认存在。',
            '切换到其他分支：本地没有且远端连不上 → 未提交，说明无法确认；两边都没有 → 未提交，先创建分支。',
            '末行署名为 Committed-by: 姓名 <邮箱>。推送失败保留本地提交；已有本地分支且其他守卫通过时，远端不可达不阻塞本地提交。',
            '网页地址只识别 github.com、gitlab.com、gitee.com、gitea.com；剔除凭据、查询、片段和 SSH 端口，分支分别编码。',
            '源是远端默认分支时不给链接。默认分支未知：GitHub / GitLab 仍给入口；Gitee / Gitea 不给。',
            'Gitee：所有者:源...所有者:合入，不查仓库 ID；Gitea：合入...源。链接缺省不影响已推送，不创建 PR/MR。',
        ],
    },
    'write-file': {
        'title': 'write-file 逻辑地图',
        'subtitle': '内容提供材料，模板提供结构，规则决定默认做法是否改变',
        'core': ('最终骨架', '模板骨架 + 内容骨架的语义合并'),
        'input': ('三类材料与落点', '写入内容 · 参考模板 · 要求 · 路径'),
        'rules': ('分阶段注入规则', '要求 > 模板分区 > 路径 > 项目 > 全局'),
        'process': ('生成与落盘', '编排全文 → 定路径 → 一次写入'),
        'boundary': ('写入边界', '内容必需 · 可选模板 · 落点可写'),
        'result': ('结果状态', '未写入 / 被中断 / 已写入'),
        'notes': [
            '模板分区要求在解析模板结构后并入；解析中途出错，已解析规则仍保留。',
            '两份骨架都有 → 按模板语义与层级合并，容不下的扩为新分区；只有一份 → 用这一份；都没有 → 未写入。',
            '内容无自带结构 → 推导文档类型 → 项目同类文件 → 类型常见结构 → 仍拿不准再查网络；类型不明则无内容骨架。',
            '内容默认不增不减，明确规则可覆盖；补充和细化不另记，覆盖默认或适用性不明才记异常。',
            '指定文件直接沿用，存在则覆盖；目录或推导路径才生成文件名。重名先加 _yyyyMMddHHmmss，仍重名再加 _2、_3…直到唯一。',
            '只有内容骨架时模板结构不生效；有模板结构才算章节占比，低于一半只提示。',
        ],
    },
    'update-file': {
        'title': 'update-file 逻辑地图',
        'subtitle': '以原文和改动条目为参照，按目标是否为空选择写入方式',
        'core': ('改动条目', '原文定位 · 动作 · 关系 · 匹配规则'),
        'input': ('输入材料', '目标文件 · 改动内容 · 要求'),
        'rules': ('持续生效的规则', '要求 > 内容要求 > 路径 > 项目 > 全局'),
        'process': ('按目标是否为空分流', '非空逐处编辑 · 空文件合并新增'),
        'boundary': ('待处理边界', '未定位 · 判不准 · 重叠冲突'),
        'result': ('结果状态', '未更新 / 被中断 / 已更新'),
        'notes': [
            '关联处动作：被本次改动废掉 → 删除；仍保留但需跟着改 → 替换；需要补入内容 → 新增到指定位置。',
            '关联处新内容默认来自改动内容或目标文件，明确规则可覆盖；解析中途出错保留已解析规则。',
            '非空文件重叠冲突：命中 > 关联，再比替换 > 新增 > 删除；关系与动作都相同则取最符合改动内容和规则的条目。',
            '空文件跳过冲突裁决，全部新增按顺序合并、一次写入；非空文件只改执行列表。',
            '没有可执行条目可成功返回未更新；未定位、判不准不写入，执行列表之外原文不动。',
        ],
    },
    'implement': {
        'title': 'implement 逻辑地图',
        'subtitle': '任务列表、自测列表与基线共同决定任务处置和整体状态',
        'core': ('任务与自测双重判定', '必须任务已完成 ∧ 必须自测已通过'),
        'input': ('输入与工作分支', '场景(默认实现) · 内容 · 分支(默认当前) · 要求 · 轮次'),
        'rules': ('切分支前后规则', '要求 > 内容要求 > 默认规则 > 上下文'),
        'process': ('执行主线', '准备 → 整理 → 逐任务 → 自测'),
        'boundary': ('执行边界', '前置 · 卡点 · 对接 · 原有问题'),
        'result': ('整体状态', '中断 / 部分完成 / 完成'),
        'notes': [
            '规则：切分支前按优先级合并（要求 > 内容要求 > 默认规则），默认规则1负责上下文兜底；材料变化重建，出错保留已解析。',
            '可跳过：按项目、代码和前置成本评估，决定不做才记跳过。必须任务的前置提升为必须做；已跳过的清处置、移前重做。',
            '非本项目前置：不补任务；本项目能按内容约定写就继续，否则没做。前置不做或没做 → 当前没做；前置跳过 → 同可跳过记跳过，否则没做。',
            'BUG：复现确认后修；工具正常但未复现 → 已解决则记依据（未知则注明），未解决但能直接定位本项目代码则只修记录问题，其余没做。',
            'CR：被本次其他任务解决 → 已完成；意见成立 → 改；执行前就不存在 → 误判作废记没做且不改文件；工具正常但验证不出 → 按 BUG 未复现。',
            '自测：按影响面补齐；改动全未做或被跳过 → 没做；只做了一部分 → 只测已做部分，其余说明原因。可跳过自测也先评估。',
            '单条已执行任务：关联要做的自测全通过 → 已完成；部分通过 → 部分完成；零通过 → 未通过（排除自测不做、非本项目、跳过）。',
            '无关联自测看基线；按任务类型不改且记依据也算已完成。项目两类命令都未定义才免做基线；修复后重测受影响范围。',
            '整体完成：两份列表排除不做、非本项目、跳过后，必须任务全完成且必须自测全通过；没做、未处理仍参与。',
        ],
    },
    'run-test': {
        'title': 'run-test 逻辑地图',
        'subtitle': '主流程冒烟和后续用例共用一份清单，是否中断与用例结果分别判定',
        'core': ('测试用例清单', '覆盖的验收标准 · 链路前置 · 结果'),
        'input': ('测试内容与要求', '用例 · 验收条件 · 方案 · 实现结果'),
        'rules': ('规则与默认规则', '要求 > 内容要求 > 默认规则 > 上下文'),
        'process': ('执行主线', '补全建链 → 主流程冒烟 → 剩余用例'),
        'boundary': ('执行边界', '卡点 · 阻塞传递 · 只测不修'),
        'result': ('状态与成功', '通过 / 部分通过 / 不通过 / 中断'),
        'notes': [
            '提取：内容里没有明确信息时自行提取，来源标自行提取；验收标准为空才中断，没有用例交给补全用例按验收标准设计。',
            '补全：关联验收标准与用例，覆盖不全的补设计并标自行设计，补齐类型、预期和手段；明确不测、非本项目的先记结果。',
            '链路与排序：按用户完成的一件事串用例，前一条是后一条的前置；业务功能、回归、设计还原随链走，场景边界、安全、性能、兼容排最后；修复缺陷的用例排最前。',
            '没有主流程就直接逐项测试。有主流程时，对主流程及其必需前置用例做冒烟。只排除卡点造成的无法验证和阻塞部分，其余全部通过才继续。已执行的冒烟用例跳过。',
            '卡点：同一卡点最多试 2 次，处理过的先确认仍有效；前置是不测或非本项目时缺的前置条件也按卡点处理，造不出记无法验证。',
            '组合结果：卡点只挡住一部分 → 无法验证 + 执行部分的结果；后续依赖被挡部分或不成立的部分 → 阻塞，依赖通过部分 → 照常执行。',
            '冒烟中断时记录「冒烟未通过」并保留已测明细。正常结束再汇总用例，排除不测和非本项目。全部通过且无组合结果记通过，部分有通过记部分通过，一条没过记不通过。',
            '成功：除不测、非本项目外都有结果且没有阻塞 → 是；无法验证算执行过；中断 → 否。全部有结果后，清理仅用于通过部分的临时文件。',
        ],
    },
}


FLOWS = {
    'flow-switch-branch': {
        'title': 'flow-switch-branch 流程图',
        'subtitle': '先判断目标是否已有，再选择切换或新建；细节放入说明框，保留清晰主线',
        'custom_layout': 'switch_branch',
        'panels': [
            ('目标与远端', [
                '缺目标不追问。已在目标分支时直接返回已切换和原因，跳过远端查询和列文件。',
                '取当前分支时同一次查 HEAD 有没有提交，新建起点时用。',
                '当前分支与目标不同或处于 detached HEAD 时，继续查目标状态。',
                '只查 origin；远端有则 fetch，两边都有才计算领先 M、落后 N。',
                '无 origin 或不可达 → 记异常，按本地处理；本地无目标时可进入新建。',
                '目标已存在 → 不使用源分支；不同步只返回状态，不自动同步。',
            ]),
            ('新建起点 · 条件与后备', [
                '来源是无 HEAD 的当前分支 → 不查本地分支和标签；有 origin 只查远端，远端有就从它新建，否则在当前位置新建。',
                '给了其他来源：本地分支 → 远端分支 → 本地标签 → 拉取远端标签。分支优先于同名标签。',
                '来源不存在或远端标签拉取失败 → 未切换；远端不可达时注明无法确认，不退回默认。',
                '未给来源：先取远端默认分支名；取不到名称才依次看 main、master。每个名称先本地、后远端。',
                '未给来源、仍无起点：无 HEAD → 在当前位置新建；有 HEAD → 未切换。',
                '本地源领先、落后或分叉 → 记录 M / N，仍按本地新建；起点使用完整引用。',
            ]),
            ('跟随与状态', [
                '本地已有直接切；仅远端有则显式 --track origin/<目标>，两种都记已切换。',
                '本地远端都有：只补缺失的 upstream；已有的即使不同也保留。补设失败记异常，仍列文件。',
                '新建用 --no-track -c，记已新建；即使从远端起步也不自动跟随来源。',
            ]),
            ('改动保护', [
                '工作区与暂存区改动一起带；与目标或起点冲突时拒绝，按失败返回。默认不 stash、不强制覆盖。',
                '--no-overwrite-ignore 保护被忽略但目标已跟踪的文件。',
                'submodule 随目标固定提交切换；有未提交改动时拒绝，未初始化时跳过。嵌套独立仓库不跟着切。',
            ]),
            ('文件清单 · 只取查询输出', [
                '在仓库根列文件：有 HEAD 取已跟踪净改动；无 HEAD 取全部已跟踪，再加未跟踪。',
                '按切换后的忽略规则筛选；关闭重命名识别，保留旧、新路径；NUL 分隔、并集去重，返回根相对路径。',
                '切换命令用 --quiet；切换反馈、跟随提示与 echo 都不混入清单。',
            ]),
            ('返回与规则边界', [
                '实际切换或新建成功且有 origin 时，返回操作前查到的目标状态。',
                '失败时，结果数据仅保留状态与已知目标；成功=否、原因等仍按返回约定给出。空字段省略。',
                '规则优先级：要求 > 路径 > 项目 > 全局；要求读取失败记异常、不阻断。',
                '规则可明确覆盖默认；未明确涉及的检查、起点和改动处理不改变。模糊规则按默认并记异常。',
                '只按字段返回；成功后不重复查 status、当前分支，规定的列文件仍执行。',
            ]),
        ],
    },
    'flow-commit': {
        'title': 'flow-commit 流程图',
        'subtitle': '左侧完成提交与推送；右侧展开推送成功后的同仓库合并请求链接判定',
        'steps': [
            ('start', '接收输入与规则', '范围 · 分支 · 信息', 'start', None),
            ('repo', '仓库可用?', None, 'decision', '是'),
            ('head', '已有 HEAD?', None, 'decision', '是'),
            ('tracked', '读取已跟踪净改动', '相对 HEAD，关闭重命名识别', 'process', None),
            ('list', '合并并筛选文件清单', '加入未跟踪 · 按范围取 · 剔除保留项', 'process', None),
            ('scope', '清单非空?', None, 'decision', '是'),
            ('branch', '分支允许提交?', None, 'decision', '是'),
            ('switch', '按需切分支', '显式范围且无范围外改动', 'process', None),
            ('message', '整理提交信息', '给定或按改动生成；署名保留空格', 'process', None),
            ('commit', '按路径提交成功?', None, 'decision', '是'),
            ('ask', '选择推送?', None, 'decision', '是'),
            ('push', '推送成功?', None, 'decision', '是'),
            ('pushed', '状态记为已推送', None, 'process', None),
            ('link', '生成可选合并请求链接', '右侧子流程；不创建 PR/MR', 'process', None),
            ('end', '返回已推送', '链接存在则附带，否则省略', 'end', None),
        ],
        'branches': [
            ('repo', '否', '未提交', '不是 Git 仓库', 'bad'),
            ('scope', '否', '未提交', '没有可提交文件', 'bad'),
            ('branch', '否', '未提交', '具体停止条件见“分支与提交边界”', 'bad'),
            ('switch', '失败', '未提交', '切分支失败或范围守卫不通过', 'bad'),
            ('commit', '否', '未提交', '暂存或提交失败', 'bad'),
            ('ask', '否', '已提交', '无 origin、连不上、问不了也不推', 'mint'),
            ('push', '否', '已提交', '记录推送失败', 'mint'),
        ],
        'detours': [
            ('head', '否', '已跟踪全部算新增', '读取 ls-files --cached 清单', 'tracked', 'list'),
        ],
        'link_flow': True,
    },
    'write-file': {
        'title': 'write-file 流程图',
        'subtitle': '读入材料，合并骨架，确定落点，一次写入',
        'steps': [
            ('start', '读取输入与规则', '内容 · 模板 · 要求 · 落点', 'start', None),
            ('content', '内容完整?', None, 'decision', '是'),
            ('output', '检查产物落点', '未给或非法时转为推导路径', 'process', None),
            ('skeleton', '解析两种骨架', '模板分区要求此时并入规则', 'process', None),
            ('skcheck', '最终骨架存在?', None, 'decision', '是'),
            ('compose', '编排完整内容', '默认保留输入信息', 'process', None),
            ('path', '落点是文件路径?', None, 'decision', '否'),
            ('filename', '文件名生成成功?', None, 'decision', '是'),
            ('write', '一次写入成功?', None, 'decision', '是'),
            ('has_template', '有模板结构?', None, 'decision', '是'),
            ('ratio', '计算章节占比', '低于一半只提示', 'process', None),
            ('end', '已写入', None, 'end', None),
        ],
        'branches': [
            ('content', '否', '未写入', '内容读取失败或为空', 'bad'),
            ('output', '不可写', '未写入', '明确落点不可写', 'bad'),
            ('skcheck', '否', '未写入', '两种骨架都得不到', 'bad'),
            ('filename', '否', '未写入', '不能生成合法文件名', 'bad'),
            ('write', '否', '未写入或被中断', '按写入异常分类', 'bad'),
        ],
        'bypasses': [
            ('path', 'write', '是：沿用路径'),
            ('has_template', 'end', '否：不算占比'),
        ],
        'panels': [
            ('规则与内容', ['模板分区要求解析后注入；解析出错保留已解析部分。', '内容默认不增不减，明确规则可覆盖。', '补充和细化不另记；覆盖默认或适用性模糊记异常。']),
            ('定骨架 · 组合与后备', [
                '两份都有 → 按模板语义、层级合并；容不下的扩成新分区。',
                '只有一份 → 用这一份；都没有 → 未写入。',
                '只有内容骨架时，模板结构不生效。',
                '内容无结构 → 先推导文档类型；类型不明则无内容骨架。',
                '结构后备：项目同类文件 → 类型常见结构 → 仍拿不准再查网络。',
            ]),
            ('定路径 · 重名递增', [
                '指定文件直接使用，已有则覆盖；目录或推导落点才生成文件名。',
                '基名取顶级标题，缺少则按内容推导；推导不出则未写入。',
                '重名先加 _yyyyMMddHHmmss；仍重名再加 _2、_3…直到唯一，均加在基名后。',
            ]),
            ('写入结果', ['模板读取异常可继续。', '只有模板结构生效时计算章节占比。', '占比低于一半只提示，不改变写入成功。']),
        ],
    },
    'update-file': {
        'title': 'update-file 流程图',
        'subtitle': '以改动前原文定位；非空文件裁决冲突，空文件合并新增',
        'steps': [
            ('start', '读取目标与规则', '目标路径 · 改动内容 · 要求', 'start', None),
            ('target', '目标可读写?', None, 'decision', '是'),
            ('items', '生成改动条目', '命中 · 关联 · 判不准 · 未定位', 'process', None),
            ('usable', '有可执行条目?', None, 'decision', '是'),
            ('empty', '目标文件为空?', None, 'decision', '否'),
            ('conflict', '裁决重叠冲突', '关系优先，再比较动作', 'process', None),
            ('edit', '逐处修改原文', '执行列表之外一个字节不动', 'process', None),
            ('write', '写入成功?', None, 'decision', '是'),
            ('end', '已更新', None, 'end', None),
        ],
        'branches': [
            ('target', '否', '未更新', '目标无效或不可读写；失败', 'bad'),
            ('items', '另存', '保留待定条目', '未定位、判不准分别返回', 'mint'),
            ('usable', '否', '未更新', '正常处理完成；成功', 'mint'),
            ('write', '否', '未更新或被中断', '写入失败', 'bad'),
        ],
        'detours': [
            ('empty', '是', '顺序合并全部新增', '跳过冲突裁决，合并后一次写入', 'conflict', 'write'),
        ],
        'panels': [
            ('规则与关联内容来源', ['要求、内容要求和上下文规则合并；解析出错保留已解析部分。', '改变条目的规则进入匹配规则。', '关联新内容默认取自改动内容或目标文件；明确规则可覆盖。']),
            ('生成条目 · 关联动作', ['被本次改动废掉 → 删除。', '仍保留、只是需要跟着改 → 替换。', '需要补入内容 → 新增到指定位置。']),
            ('冲突裁决', ['非空文件同一原文范围重叠才比较。', '先比关系：命中 > 关联；再比动作：替换 > 新增 > 删除。', '关系、动作都相同 → 取最符合改动内容和规则的条目。', '空文件所有新增顺序合并，不裁决。']),
            ('结果', ['未定位与判不准不写入。', '无可执行条目可成功返回未更新。']),
        ],
    },
    'implement': {
        'title': 'implement 流程图',
        'subtitle': '准备工作分支、逐任务执行、集中自测，最后判定任务处置',
        'steps': [
            ('start', '验证参数', '默认需求实现 / 当前分支 / 上下文兜底', 'start', None),
            ('prepare', '准备分支与材料', '切前规则；切后补读并重建', 'process', None),
            ('ready', '准备成功?', None, 'decision', '是'),
            ('tasks', '提取与整理任务', '任务、自测、原有问题三份记录', 'process', None),
            ('nonempty', '任务或自测非空?', None, 'decision', '是'),
            ('process', '逐条处理任务', '可跳过 · 前置 · BUG / CR\n具体分流见右侧说明', 'process', None),
            ('selftest', '执行自测任务', '按已做改动取范围\n统一集中执行', 'process', None),
            ('failed', '仍有不通过?', None, 'decision', '否或到上限'),
            ('baseline', '最终基线检查', '与第一次修改前的基线比较', 'process', None),
            ('disposition', '更新任务处置', '全通过 / 部分通过 / 零通过\n无关联自测看基线', 'process', None),
            ('complete', '任务完成且自测通过?', None, 'decision', '是'),
            ('end', '完成', None, 'end', None),
        ],
        'branches': [
            ('ready', '否', '中断', '参数、分支或核心内容失败', 'bad'),
            ('nonempty', '否', '中断', '没有解析出任务项', 'bad'),
            ('complete', '否', '部分完成', '必须任务未完成或必须自测未通过', 'bad'),
        ],
        'loop': ('failed', '是且未到上限', '修复并重测', '更新影响范围与关联', 'selftest'),
        'panels': [
            ('规则与基线', [
                '要求 > 内容要求 > 默认规则 > 上下文；默认规则1先从上下文补缺省参数，切分支前生效、材料变化重建。',
                '规则解析出错保留已解析部分。',
                '有检查或验证命令就执行已有命令；两类都没有才免做基线、按通过算。',
            ]),
            ('逐条任务 · 可跳过与前置', [
                '可跳过 → 按项目、代码和前置成本评估；决定不做才记跳过。',
                '配套改动补成任务；必须任务的前置提升为必须做，已跳过的清处置、移前重做。',
                '非本项目前置 → 不补任务；本地能按内容约定写就做，写不下去记没做。',
                '前置不做/没做 → 当前没做；前置跳过 → 同可跳过记跳过，否则没做；卡点、对接与原有问题分开。',
            ]),
            ('逐条任务 · BUG / CR 分流', [
                'BUG 复现且确认问题 → 按改动任务处理。',
                '工具正常但未复现：已解决 → 记依据，未知则注明；未解决但能直接定位本项目代码 → 只修记录问题；其余 → 没做。',
                'CR 被本次其他任务解决 → 已完成并记依据；意见成立 → 按改动任务处理。',
                'CR 执行前就不存在 → 整条意见误判作废记没做，不改任何文件；工具正常但验证不出 → 按 BUG 未复现处理。',
            ]),
            ('自测执行 · 范围与重测', [
                '要测的改动全未做或被跳过 → 不执行，记没做。',
                '只有部分已做 → 只测已做改动，未测部分写原因；可跳过自测同样先评估。',
                '工具、环境处理不了或对接问题 → 没做；本地不符约定仍照常修。',
                '修复后更新影响面与关联，重测相关自测；到轮次上限仍不通过的保留。',
            ]),
            ('单条任务处置 → 整体状态', [
                '已执行任务按关联要做的自测判定：\n全通过 → 已完成\n部分通过 → 部分完成\n零通过 → 未通过',
                '单条判定排除自测不做、非本项目、跳过；无关联要做自测时，基线通过 → 已完成。',
                '按任务类型不改且记了依据 → 已完成；未执行项保留不做、非本项目、跳过、没做等处置。',
                '整体完成：两份列表排除不做、非本项目、跳过后，必须任务全完成且必须自测全通过；没做、未处理仍参与。',
            ]),
        ],
    },
    'run-test': {
        'title': 'run-test 流程图',
        'subtitle': '有主流程时先做冒烟，没有主流程时直接逐项测试',
        'steps': [
            ('start', '读取测试内容与要求', '没给时从上下文提取', 'start', None),
            ('read', '内容可读且非空?', None, 'decision', '是'),
            ('rules', '合并规则列表', '要求 > 内容要求 > 默认规则', 'process', None),
            ('extract', '提取信息', '验收标准 · 用例 · 测试方案', 'process', None),
            ('acceptance', '有验收标准?', None, 'decision', '是'),
            ('complete', '补全用例与建立链路', '关联覆盖 · 补设计 · 补字段\n建链 · 排序', 'process', None),
            ('executable', '有可执行用例?', None, 'decision', '是'),
            ('main_flow', '有需要走通的主流程?', None, 'decision', '是'),
            ('smoke', '执行主流程冒烟', '主流程及其必需的前置用例', 'process', None),
            ('smoke_ok', '其余部分全部通过?', None, 'decision', '是'),
            ('run', '执行剩余用例', '已有结果的跳过', 'process', None),
            ('next', '处理后续用例', '依赖部分不成立 → 阻塞', 'process', '全部有结果'),
            ('cleanup', '清理临时文件', '仅用于通过部分的可清理', 'process', None),
            ('judge', '判定状态与成功', '状态看用例结果 · 成功看阻塞', 'process', None),
            ('end', '返回结果', '状态 · 用例 · 缺陷 · 验收覆盖', 'end', None),
        ],
        'branches': [
            ('read', '否', '中断', '读取异常，或上下文也没有内容', 'bad'),
            ('acceptance', '否', '中断', '没有验收标准，无法测试', 'bad'),
            ('executable', '否', '中断', '除不测、非本项目外没有用例', 'bad'),
            ('smoke_ok', '否', '中断 · 冒烟未通过', '成功为否，保留已测明细', 'bad'),
        ],
        'bypasses': [('main_flow', 'run', '否')],
        'loop': ('next', '还有未测用例', '取下一条', '已记阻塞的跳过', 'run'),
        'loop_return_label': '继续执行',
        'panels': [
            ('规则与提取', [
                '要求和内容里带的要求能覆盖默认规则；默认规则不记异常。',
                '没有明确的验收标准、用例或方案时自行提取，来源标自行提取。',
                '没有测试方案 → 用项目脚本、工程配置、README 里的运行方式，记一条异常。',
            ]),
            ('补全、链路与排序', [
                '关联验收标准与用例；覆盖不全的补设计，来源标自行设计；补齐类型、预期、手段。',
                '明确不测 → 不测，原因写依据；不归本项目 → 非本项目。',
                '链上按业务先后排；场景边界、安全、性能、兼容排最后；修复缺陷的用例排最前。',
            ]),
            ('冒烟后是否继续', [
                '只排除由卡点造成的无法验证和阻塞部分，保留它们各自的结果。其余部分全部通过才继续。',
                '同一用例里回调缺密钥、金额校验通过，可以继续。若金额错误，记录「冒烟未通过」并中断。',
                '继续时复用本轮冒烟结果。中断时返回已取得的用例结果、缺陷和验收覆盖。',
            ]),
            ('卡点与组合结果', [
                '同一卡点最多试 2 次；处理过的先确认仍有效，失效按原办法再处理一次。',
                '前置是不测或非本项目 → 缺的前置条件按卡点处理，造不出记无法验证。',
                '只挡住一部分 → 无法验证 + 执行部分的结果（通过 / 部分通过 / 不通过）。',
                '后续依赖被挡部分或不成立的部分 → 阻塞并沿链传递；依赖通过部分 → 照常执行。',
            ]),
            ('状态与成功', [
                '状态不计不测、非本项目：全部通过且没有组合结果 → 通过；有通过或部分通过 → 部分通过；一条没过 → 不通过。',
                '成功：都有结果且没有阻塞 → 是；无法验证算执行过；中断 → 否。',
                '只测不修：业务实现、业务配置或架构设计的问题记为缺陷。',
                '保留已有断言及其约束。登记项目内新增或修改的测试相关文件，一次性脚本放在仓库外。',
            ]),
        ],
    },
}


def note_panel(d: Diagram, x: float, y: float, width: float, title: str, lines: list[str]) -> float:
    """说明正文用 14 号字，按实际文本宽度留出换行与段间距。"""
    heights = [max(24, wrap_lines(line, 14, width - 36) * 24) for line in lines]
    height = 52 + sum(heights) + max(0, len(lines) - 1) * 8 + 18
    d.box(x, y, width, height, '', role='note')
    d.text(x + 18, y + 14, width - 36, 26, title, size=16, bold=True)
    text_y = y + 52
    for line, text_height in zip(lines, heights):
        d.text(x + 18, text_y, width - 36, text_height, line, size=14, valign='top')
        text_y += text_height + 8
    return y + height


def add_process_note(diagram: Diagram, stem: str) -> None:
    """在标题下放全程说明框，原有图形与折点整体下移，保留相对布局。"""
    offset = 176
    for cell in diagram.cells:
        geometry = cell.find('mxGeometry')
        if geometry is None:
            continue
        if cell.get('vertex') == '1' and float(geometry.get('y', '0')) >= 120:
            geometry.set('y', str(float(geometry.get('y')) + offset))
        elif cell.get('edge') == '1':
            for point in geometry.findall('Array[@as="points"]/mxPoint'):
                point.set('y', str(float(point.get('y', '0')) + offset))
    diagram.bounds[3] += offset

    x = 70 if stem.endswith('-logic') else 140
    width = 1610 if stem == 'skill-flow-commit-flow' else (1380 if stem.endswith('-flow') else 1150)
    y = 120
    diagram.box(x, y, width, 144, '', role='note')
    diagram.text(x + 18, y + 14, width - 36, 26, '规则约定与异常列表 · 全程适用', size=16, bold=True)
    lines = [
        '规则约定贯穿整个执行过程，按优先级处理规则冲突与默认做法。',
        '异常随过程记录并汇总返回；成功时也可能附带不阻塞的异常。',
        '图中不逐项展开；具体覆盖条件、记录方式和返回要求，以技能正文为准。',
    ]
    for index, line in enumerate(lines):
        diagram.text(x + 18, y + 48 + index * 26, width - 36, 24, line, size=14)


def save_and_export(diagram: Diagram, stem: str) -> None:
    add_process_note(diagram, stem)
    source = OUT / f'{stem}.drawio'
    image = OUT / f'{stem}.png'
    diagram.save(str(source))
    diagram.export(str(source), str(image), scale=diagram.scale_for(4000))


def logic_map(name: str, spec: dict, *, boundary_limits_core: bool = False) -> None:
    d = Diagram(spec['title'], spec['subtitle'])
    left_a = d.box(70, 150, 290, 78, *spec['input'], role='lav')
    left_b = d.box(70, 360, 290, 78, *spec['rules'], role='apricot')
    core = d.box(490, 245, 280, 100, *spec['core'], role='key', size=16)
    right_a = d.box(900, 130, 320, 78, *spec['process'], role='lav')
    right_b = d.box(900, 300, 320, 78, *spec['boundary'], role='apricot')
    right_c = d.box(900, 470, 320, 78, *spec['result'], role='mint')
    d.edge(left_a, core, '输入', src='R', dst=(0, 0.3))
    d.edge(left_b, core, '约束', src='R', dst=(0, 0.7))
    d.edge(core, right_a, '驱动', src=(1, 0.2), dst='L', points=[(810, 265), (810, 169)])
    if boundary_limits_core:
        d.edge(right_b, core, '限定', src='L', dst=(1, 0.5), points=[(840, 339), (840, 295)])
    else:
        d.edge(core, right_b, '约束', src=(1, 0.5), dst='L', points=[(840, 295), (840, 339)])
    d.edge(core, right_c, '形成', src=(1, 0.8), dst='L', points=[(810, 325), (810, 509)])
    note_y = 620
    if name == 'flow-commit':
        remote = d.box(70, 650, 290, 90, '链接输入', 'origin 地址 · 本次推送分支\n远端默认分支', role='lav')
        policy = d.box(490, 650, 280, 90, '同仓库链接判定', '精确平台 · 分支条件\n地址规范化 · 分支编码', role='apricot')
        link = d.box(900, 650, 320, 90, '可选 PR / MR 入口', '四个平台分别拼接\n不生成链接也保持已推送', role='mint')
        d.edge(right_c, policy, '仅推送成功', src='B', dst='T', points=[(1060, 590), (630, 590)])
        d.edge(remote, policy, '提供依据', src='R', dst='L')
        d.edge(policy, link, '生成或省略', src='R', dst='L')
        note_y = 810
    bottom = note_panel(d, 70, note_y, 1150, '读图要点 · 条件与处理', spec['notes'])
    d.legend(70, bottom + 24, [('key', '核心对象'), ('lav', '输入与处理'), ('apricot', '规则与边界'), ('mint', '结果')])
    d.footer(70, bottom + 58, '读图：从中心对象向外看输入、规则、处理、边界和结果。', w=1150)
    save_and_export(d, f'skill-{name}-logic')


def pr_link_flow(d: Diagram, caller: str, caller_y: float) -> float:
    steps = [
        ('normalize', '规范化 origin 地址', 'scp / http / https / ssh → HTTPS', 'rect', 68, None),
        ('platform', '精确命中四个平台?', None, 'diamond', 88, '是'),
        ('default', '源是远端默认分支?', None, 'diamond', 88, '否 / 未知'),
        ('encode', '分别编码分支名', 'encodeURIComponent；合入已知时编码', 'rect', 68, None),
        ('hub_lab', 'GitHub / GitLab?', None, 'diamond', 88, '否'),
        ('target', '已取得合入分支?', None, 'diamond', 88, '是'),
        ('gitee', '平台是 Gitee?', None, 'diamond', 88, '是'),
        ('owner', '取得所有者?', None, 'diamond', 88, '是'),
        ('gitee_link', 'Gitee 入口', '所有者:源...所有者:合入', 'pill', 68, None),
    ]
    ids = {}
    ys = {}
    for index, (key, title, sub, shape, height, _) in enumerate(steps):
        y = 120 + index * 130
        role = 'apricot' if shape == 'diamond' else 'mint' if shape == 'pill' else 'lav'
        ids[key] = d.box(1000, y, 300, height, title, sub, role=role, shape=shape)
        ys[key] = (y, height)
    for source, target in zip(steps, steps[1:]):
        d.edge(ids[source[0]], ids[target[0]], source[5], src='B', dst='T')
    results = [
        ('platform', '否', '省略链接', '缺失或不支持的地址、域名、端口'),
        ('default', '是', '省略链接', '默认分支自身不生成入口'),
        ('hub_lab', '是', 'GitHub / GitLab 入口', '只指定源；默认目标可由网页选择'),
        ('target', '否', '省略链接', 'Gitee / Gitea 必须知道合入分支'),
        ('gitee', '否', 'Gitea 入口', '合入...源，expand=true'),
        ('owner', '否', '省略链接', 'Gitee 所有者取路径第一段'),
    ]
    for source, label, title, sub in results:
        y, height = ys[source]
        result = d.box(1430, y + (height - 68) / 2, 320, 68, title, sub, role='mint', shape='pill')
        d.edge(ids[source], result, label, src='R', dst='L')
    d.edge(caller, ids['normalize'], '展开', src='R', dst='L', dashed=True,
           points=[(890, caller_y + 34), (890, 154)], label_offset=-0.9)
    bottom = note_panel(d, 1000, 1300, 750, '地址与分支', [
        '精确识别 github.com、gitlab.com、gitee.com、gitea.com，不猜自建域名或子域名。',
        '去掉 .git、末尾斜线、账号、令牌、查询、片段和 SSH 端口；非默认网页端口不支持。',
        '源 = 本次推送分支；合入 = ls-remote --symref origin HEAD 返回的远端默认分支。',
        '源与合入分别编码 / # + & % 等字符；本地路径、file 或其他协议不给链接。',
    ])
    bottom = note_panel(d, 1000, bottom + 30, 750, '平台入口格式', [
        'GitHub：/compare/源?expand=1',
        'GitLab：/-/merge_requests/new?merge_request[source_branch]=源',
        'Gitee：/pull/new/所有者:源...所有者:合入，不带 source_repo、不查仓库 ID。',
        'Gitea：/compare/合入...源?expand=true；分支顺序与 Gitee 相反。',
    ])
    bottom = note_panel(d, 1000, bottom + 30, 750, '分支与提交边界', [
        '清单剔除已暂存删除但磁盘仍在的路径；只有清单内新文件先暂存。',
        'detached HEAD，或当前分支尚无提交但远端已有同名分支 → 未提交。',
        '切换到其他分支，本地没有：远端连不上 → 未提交，说明无法确认；两边都没有 → 未提交，先创建分支。',
        '本地落后远端或已分叉 → 提交前停止；已有本地分支且其他守卫通过时，远端不可达不阻塞本地提交。',
        '末行署名 Committed-by: 姓名 <邮箱>；推送失败保留本地提交。',
        '右侧所有出口都保留已推送；只返回链接，不主动合并、创建 PR/MR 或发布。',
    ])
    return bottom


def switch_branch_flowchart(spec: dict) -> None:
    """已有目标与新建来源分开选路，汇入同一执行判断，避免重复展开。"""
    d = Diagram(spec['title'], spec['subtitle'])
    steps = [
        ('start', 120, '接收输入与规则', '目标 · 来源 · 要求', 'pill', 'peach', 52, None),
        ('repo', 238, '仓库与目标参数有效?', None, 'diamond', 'apricot', 88, '是'),
        ('same', 356, '已在目标分支?', None, 'diamond', 'apricot', 88, '否'),
        ('state', 474, '查询目标分支状态', '本地分支与 origin 同名分支', 'rect', 'lav', 68, None),
        ('exists', 592, '目标分支已存在?', None, 'diamond', 'apricot', 88, '是'),
        ('existing', 710, '采用已有目标分支', '本地优先；仅远端时跟踪 origin', 'rect', 'lav', 68, None),
        ('operate', 950, '切换或新建成功?', None, 'diamond', 'apricot', 88, '是'),
        ('record', 1068, '记录状态与处理跟随', '已有 → 已切换；新建 → 已新建', 'rect', 'lav', 68, None),
        ('files', 1186, '列出带过去的文件', '查询路径取并集，不混入命令反馈', 'rect', 'lav', 68, None),
        ('end', 1304, '成功返回', '按条件附带起点、文件、状态与异常', 'pill', 'key', 52, None),
    ]
    ids = {}
    ys = {}
    for key, y, title, sub, shape, role, height, _ in steps:
        ids[key] = d.box(140, y, 280, height, title, sub, role=role, shape=shape)
        ys[key] = (y, height)
    for source, target in zip(steps, steps[1:]):
        if source[0] != 'existing':
            d.edge(ids[source[0]], ids[target[0]], source[7], src='B', dst='T')

    for source, label, title, sub, role in [
        ('repo', '否', '未切换 · 失败', '非仓库或缺少目标，不追问', 'bad'),
        ('same', '是', '已切换 · 成功', '已在目标分支，跳过远端查询', 'mint'),
        ('operate', '否', '未切换 · 失败', '记录切换或新建的具体异常', 'bad'),
    ]:
        y, height = ys[source]
        result = d.box(550, y + (height - 64) / 2, 260, 64, title, sub, role=role, shape='pill')
        d.edge(ids[source], result, label, src='R', dst='L')

    origin = d.box(550, 710, 260, 68, '解析新建起点', '给定来源或默认分支；见右侧说明', role='lav')
    no_origin = d.box(550, 828, 260, 64, '未切换 · 失败', '起点定不出，记录原因', role='bad', shape='pill')
    d.edge(ids['exists'], origin, '否', src='R', dst='T', points=[(680, 636)], label_offset=-0.5)
    d.edge(origin, no_origin, '定不出', src='B', dst='T')
    join = d.box(276, 906, 8, 8, '', role='key', shape='circle')
    d.edge(ids['existing'], join, src='B', dst='T')
    d.edge(origin, join, '可新建', src='L', dst='R', points=[(480, 744), (480, 910)], label_offset=-0.5)
    d.edge(join, ids['operate'], src='B', dst='T')

    panel_y = 130
    for title, lines in spec['panels']:
        panel_y = note_panel(d, 900, panel_y, 620, title, lines) + 30
    bottom = max(1400, panel_y)
    d.legend(140, bottom + 5, [('peach', '起点'), ('lav', '处理'), ('apricot', '判断'), ('bad', '失败返回'), ('mint', '提前成功')])
    d.footer(140, bottom + 42, '读图：主线自上而下；已有目标与新建来源二选一，侧面出口直接返回；黄色框补充条件。', w=1380)
    save_and_export(d, 'skill-flow-switch-branch-flow')


def flowchart(name: str, spec: dict) -> None:
    if spec.get('custom_layout') == 'switch_branch':
        switch_branch_flowchart(spec)
        return
    d = Diagram(spec['title'], spec['subtitle'])
    ids = {}
    ys = {}
    shape = {'start': ('pill', 'peach', 52), 'end': ('pill', 'key', 52), 'decision': ('diamond', 'apricot', 88), 'process': ('rect', 'lav', 68)}
    for index, (key, title, sub, kind, _) in enumerate(spec['steps']):
        y = 120 + index * 118
        s, role, height = shape[kind]
        ids[key] = d.box(140, y, 280, height, title, sub if kind != 'decision' else None, role=role, shape=s)
        ys[key] = (y, height)
    for source, target in zip(spec['steps'], spec['steps'][1:]):
        d.edge(ids[source[0]], ids[target[0]], source[4], src='B', dst='T', key=source[0] == 'commit')
    for source, label, title, sub, role in spec['branches']:
        y, height = ys[source]
        side = d.box(550, y + (height - 64) / 2, 260, 64, title, sub, role=role)
        d.edge(ids[source], side, label, src='R', dst='L', dashed=label == '另存')
    for source, label, title, sub, row, target in spec.get('detours', []):
        source_y, source_h = ys[source]
        row_y, row_h = ys[row]
        side = d.box(550, row_y + (row_h - 68) / 2, 260, 68, title, sub, role='lav')
        d.edge(ids[source], side, label, src='R', dst='T', points=[(680, source_y + source_h / 2)], label_offset=-0.5)
        target_y, _ = ys[target]
        join_y = target_y - 24
        d.edge(side, ids[target], src='B', dst='T', points=[(680, join_y), (280, join_y)])
    for source, target, label in spec.get('bypasses', []):
        source_y, source_h = ys[source]
        target_y, target_h = ys[target]
        d.edge(ids[source], ids[target], label, src='L', dst='L', points=[(70, source_y + source_h / 2), (70, target_y + target_h / 2)])
    if 'loop' in spec:
        source, label, title, sub, target = spec['loop']
        y, height = ys[source]
        loop = d.box(550, y + (height - 68) / 2, 260, 68, title, sub, role='lav')
        d.edge(ids[source], loop, label, src='R', dst='L')
        target_y, target_h = ys[target]
        d.edge(loop, ids[target], spec.get('loop_return_label', '重测'), src='B', dst='R', points=[(820, y + 110), (820, target_y + target_h / 2)])
    bottom = 120 + len(spec['steps']) * 118
    if spec.get('link_flow'):
        bottom = max(bottom, pr_link_flow(d, ids['link'], ys['link'][0]) + 40)
    else:
        panel_y = 130
        for title, lines in spec['panels']:
            panel_y = note_panel(d, 900, panel_y, 620, title, lines) + 30
        bottom = max(bottom, panel_y)
    d.legend(140, bottom + 5, [('peach', '起止'), ('lav', '处理'), ('apricot', '判断'), ('bad', '失败或未完成'), ('mint', '保留结果')])
    if spec.get('link_flow'):
        d.footer(140, bottom + 42, '读图：两组流程均自上而下；虚线展开链接判定，右侧各出口返回主流程，保持已推送。', w=1610)
    else:
        d.footer(140, bottom + 42, '读图：主路径自上而下；侧面分支给出执行出口，黄色说明按步骤补充条件与处理。', w=1380)
    save_and_export(d, f'skill-{name}-flow')


def main() -> None:
    for name, spec in MAPS.items():
        logic_map(name, spec)
        flowchart(name, FLOWS[name])


if __name__ == '__main__':
    main()
