#!/usr/bin/env python3
"""Generate editable logic maps and flowcharts for the four shared skills."""

from __future__ import annotations

import os
import sys
from pathlib import Path


KIT_ROOT = Path(os.environ.get('DIAGRAM_KIT_ROOT', Path.home() / '.agents/skills/diagram-kit'))
sys.path.insert(0, str(KIT_ROOT / 'scripts'))

from drawio_kit import Diagram  # noqa: E402


OUT = Path(__file__).resolve().parent

MAPS = {
    'flow-commit': {
        'title': 'flow-commit 逻辑地图',
        'subtitle': '文件清单约束提交；推送结果、origin 和默认分支共同决定可选的合并请求入口',
        'core': ('最终文件清单', '已跟踪候选 + 未跟踪 - 取消跟踪保留项'),
        'input': ('输入与范围', '路径清单 · 目标分支 · 提交信息'),
        'rules': ('持续生效的规则', '要求 > 路径 > 项目 > 全局'),
        'process': ('提交主线', '检查分支 → 整理信息 → 按路径提交'),
        'boundary': ('安全边界', '跨分支守卫 · 远端落后 · 暂存隔离'),
        'result': ('提交与推送状态', '未提交 / 已提交 / 已推送'),
        'notes': [
            '有 HEAD 取已跟踪净改动；无 HEAD 取全部已跟踪并视为新增。加入未跟踪、按范围筛选，再剔除取消跟踪保留项。',
            '末行署名为 Committed-by: 姓名 <邮箱>。推送失败保留本地提交；远端无法查询时可继续本地提交。',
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
        'notes': ['模板分区要求在解析模板结构后并入；解析中途出错，已解析规则仍保留。', '补充或细化默认做法不另记录；覆盖默认做法或适用性模糊才记异常。', '指定文件路径直接使用；目录或推导路径才生成文件名。有模板结构才计算章节占比。'],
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
        'notes': ['关联处新内容默认来自改动内容或目标文件，明确规则可覆盖；解析中途出错保留已解析规则。', '空文件跳过冲突裁决，全部新增按顺序合并、一次写入；非空文件只改执行列表。', '没有可执行条目可成功返回未更新；执行列表之外原文不动。'],
    },
    'implement': {
        'title': 'implement 逻辑地图',
        'subtitle': '任务列表、自测列表与基线共同决定任务处置和整体状态',
        'core': ('任务与自测双重判定', '必须任务已完成 ∧ 必须自测已通过'),
        'input': ('输入与工作分支', '场景 · 内容 · 分支 · 要求 · 轮次'),
        'rules': ('切分支前后规则', '要求 > 默认规则 > 内容要求 > 上下文'),
        'process': ('执行主线', '准备 → 整理 → 逐任务 → 自测'),
        'boundary': ('执行边界', '前置 · 卡点 · 对接 · 原有问题'),
        'result': ('整体状态', '中断 / 部分完成 / 完成'),
        'notes': ['切分支前先合并规则；材料变化时重建；规则解析中途出错保留已解析部分。', '必须任务的前置提升为必须做；已跳过的前置清掉处置，移到当前任务之前重做。', '只有项目未定义检查和验证命令时才不做基线、按通过处理；有任一类就执行已有命令。', '整体状态同时检查任务与自测；两边排除不做、非本项目、经评估跳过，没做和未处理仍参与。'],
    },
}


FLOWS = {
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
            ('branch', '否', '未提交', '分支缺失、落后或分叉', 'bad'),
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
            ('规则', ['模板分区要求在解析后注入。', '补充和细化不另记录。', '覆盖默认做法、适用性模糊记异常。', '解析出错保留已解析规则。']),
            ('落点', ['指定文件直接用路径，已有则覆盖。', '目录或未给落点时才生成文件名。', '按标题命名，重名时加后缀避让。']),
            ('结果', ['模板读取异常可继续。', '只有模板结构生效时计算章节占比。', '占比低只提示，不改变写入成功。']),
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
            ('规则', ['要求、内容要求和上下文规则合并。', '改变条目的规则进入匹配规则。', '解析出错保留已解析规则。']),
            ('冲突', ['非空文件同一原文范围重叠才比较。', '命中 > 关联；替换 > 新增 > 删除。', '空文件所有新增顺序合并，不裁决。']),
            ('结果', ['未定位与判不准不写入。', '无可执行条目可成功返回未更新。']),
        ],
    },
    'implement': {
        'title': 'implement 流程图',
        'subtitle': '准备工作分支、逐任务执行、集中自测，最后判定任务处置',
        'steps': [
            ('start', '验证参数', '场景 · 内容 · 工作分支', 'start', None),
            ('prepare', '准备分支与材料', '切前规则；切后补读并重建', 'process', None),
            ('ready', '准备成功?', None, 'decision', '是'),
            ('tasks', '提取与整理任务', '任务、自测、原有问题三份记录', 'process', None),
            ('nonempty', '任务或自测非空?', None, 'decision', '是'),
            ('process', '逐条处理任务', '前置提升与重做 · 卡点 · 类型 · 基线', 'process', None),
            ('selftest', '执行自测任务', '第一轮统一执行', 'process', None),
            ('failed', '仍有不通过?', None, 'decision', '否或到上限'),
            ('baseline', '最终基线检查', '与第一次修改前的基线比较', 'process', None),
            ('disposition', '更新任务处置', '按关联自测结果计算', 'process', None),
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
            ('规则与准备', ['只有“要求”能覆盖技能默认规则。', '切分支前生效；材料变化时重建。', '解析出错保留已解析规则。']),
            ('任务边界', ['配套改动补成任务，先处理前置。', '必须任务的前置提升为必须做。', '已跳过前置清掉处置、移前重做。', '明确不做的前置不绕开。', '卡点、对接问题与原有问题分开。']),
            ('自测与结果', ['失败后修复并重测受影响范围。', '必须任务全完成，必须自测全通过。', '不做、非本项目、经评估跳过不计入。', '上限后仍有不通过则部分完成。']),
            ('基线', ['有检查或验证命令就执行已有命令。', '两类都未定义才不做基线、按通过算。']),
        ],
    },
}


def save_and_export(diagram: Diagram, stem: str) -> None:
    source = OUT / f'{stem}.drawio'
    image = OUT / f'{stem}.png'
    diagram.save(str(source))
    diagram.export(str(source), str(image), scale=diagram.scale_for(4000))


def logic_map(name: str, spec: dict) -> None:
    d = Diagram(spec['title'], spec['subtitle'])
    left_a = d.box(70, 150, 290, 78, *spec['input'], role='lav')
    left_b = d.box(70, 360, 290, 78, *spec['rules'], role='apricot')
    core = d.box(490, 245, 280, 100, *spec['core'], role='key', size=16)
    right_a = d.box(900, 130, 320, 78, *spec['process'], role='lav')
    right_b = d.box(900, 300, 320, 78, *spec['boundary'], role='apricot')
    right_c = d.box(900, 470, 320, 78, *spec['result'], role='mint')
    d.edge(left_a, core, '输入', src='R', dst=(0, 0.3))
    d.edge(left_b, core, '约束', src='R', dst=(0, 0.7))
    if name == 'flow-commit':
        d.edge(core, right_a, '驱动', src=(1, 0.2), dst='L', points=[(810, 265), (810, 169)])
        d.edge(core, right_b, '约束', src=(1, 0.5), dst='L', points=[(840, 295), (840, 339)])
        d.edge(core, right_c, '形成', src=(1, 0.8), dst='L', points=[(810, 325), (810, 509)])
    else:
        d.edge(core, right_a, '驱动', src=(1, 0.2), dst='L')
        d.edge(core, right_b, '约束', src=(1, 0.5), dst='L')
        d.edge(core, right_c, '形成', src=(1, 0.8), dst='L')
    note_y = 620
    if name == 'flow-commit':
        remote = d.box(70, 650, 290, 90, '链接输入', 'origin 地址 · 本次推送分支\n远端默认分支', role='lav')
        policy = d.box(490, 650, 280, 90, '同仓库链接判定', '精确平台 · 分支条件\n地址规范化 · 分支编码', role='apricot')
        link = d.box(900, 650, 320, 90, '可选 PR / MR 入口', '四个平台分别拼接\n不生成链接也保持已推送', role='mint')
        d.edge(right_c, policy, '仅推送成功', src='B', dst='T', points=[(1060, 590), (630, 590)])
        d.edge(remote, policy, '提供依据', src='R', dst='L')
        d.edge(policy, link, '生成或省略', src='R', dst='L')
        note_y = 810
    bottom = d.panel(70, note_y, 1150, '读图要点', spec['notes'])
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
    bottom = d.panel(1000, 1300, 750, '地址与分支', [
        '精确识别 github.com、gitlab.com、gitee.com、gitea.com，不猜自建域名或子域名。',
        '去掉 .git、末尾斜线、账号、令牌、查询、片段和 SSH 端口；非默认网页端口不支持。',
        '源 = 本次推送分支；合入 = ls-remote --symref origin HEAD 返回的远端默认分支。',
        '源与合入分别编码 / # + & % 等字符；本地路径、file 或其他协议不给链接。',
    ])
    bottom = d.panel(1000, bottom + 30, 750, '平台入口格式', [
        'GitHub：/compare/源?expand=1',
        'GitLab：/-/merge_requests/new?merge_request[source_branch]=源',
        'Gitee：/pull/new/所有者:源...所有者:合入，不带 source_repo、不查仓库 ID。',
        'Gitea：/compare/合入...源?expand=true；分支顺序与 Gitee 相反。',
    ])
    bottom = d.panel(1000, bottom + 30, 750, '提交与返回边界', [
        '清单剔除已暂存删除但磁盘仍在的路径；只有清单内新文件先暂存。',
        '远端落后或分叉在提交前停止；远端不可达不阻塞已有本地分支的提交。',
        '末行署名 Committed-by: 姓名 <邮箱>；推送失败保留本地提交。',
        '右侧所有出口都保留已推送；只返回链接，不主动合并、创建 PR/MR 或发布。',
    ])
    return bottom


def flowchart(name: str, spec: dict) -> None:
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
        d.edge(loop, ids[target], '重测', src='B', dst='R', points=[(820, y + 110), (820, target_y + target_h / 2)])
    bottom = 120 + len(spec['steps']) * 118
    if spec.get('link_flow'):
        bottom = max(bottom, pr_link_flow(d, ids['link'], ys['link'][0]) + 40)
    else:
        for index, (title, lines) in enumerate(spec['panels']):
            d.panel(900, 130 + index * 300, 400, title, lines)
    d.legend(140, bottom + 5, [('peach', '起止'), ('lav', '处理'), ('apricot', '判断'), ('bad', '失败或未完成'), ('mint', '保留结果')])
    if spec.get('link_flow'):
        d.footer(140, bottom + 42, '读图：两组流程均自上而下；虚线展开链接判定，右侧各出口返回主流程，保持已推送。', w=1610)
    else:
        d.footer(140, bottom + 42, '读图：主路径自上而下；侧面分支表示异常、提前返回或替代路径。完整条件见文档表格。', w=1130)
    save_and_export(d, f'skill-{name}-flow')


def main() -> None:
    for name, spec in MAPS.items():
        logic_map(name, spec)
        flowchart(name, FLOWS[name])


if __name__ == '__main__':
    main()
