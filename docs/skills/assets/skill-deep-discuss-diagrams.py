#!/usr/bin/env python3
"""生成 deep-discuss 的逻辑地图和流程图。"""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path


path = Path(__file__).with_name('skill-logic-maps.py')
spec = spec_from_file_location('skill_logic_maps', path)
maps = module_from_spec(spec)
spec.loader.exec_module(maps)

maps.logic_map('deep-discuss', {
    'title': 'deep-discuss 逻辑地图',
    'subtitle': '场景限定范围，事项与待确认结论推动讨论',
    'input': ('讨论输入', '场景 · 讨论内容 · 要求'),
    'rules': ('持续生效的规则', '要求 > 路径 > 项目 > 全局'),
    'core': ('事项与结论', '已定事项 · 未决问题 · 待确认项'),
    'process': ('查证与提问', '先查必要事实 · 分批提问 · 更新结论'),
    'boundary': ('场景与影响', '所选场景范围 · 重聊及受影响事项'),
    'result': ('结果与去向', '按确认先后编排行号 · 其他场景 · 全部异常'),
    'notes': [
        '缺少话题先询问。逐个校验所选场景，合并其范围；未指定且推导无果才用全场景。',
        '明确事项逐层细化，模糊事项用已定内容限定范围；无法限定时暂不出题。',
        '先查项目记忆、上下文、本地资料和对话。查不到就派子代理查官方资料，仍未知才问用户。',
        '查明即写入项目记忆，更新事实和受影响事项。独立问题可继续，本轮漏答沿用原 Q 号。',
        '确认轮中拟定 C、事实 D、推断 T 各组一题，同轮提出最多三题。可按条目答复。',
        '连续两次明确本次或本期不处理，结论标记为本次或本期不处理。',
        '来源记录形成方式；用户只同意时保留原来源，明确改法按用户内容更新。',
        '结果表按确认顺序从 1 编号。中断注明步骤和原因，异常列表有记录就全部返回。',
        '普通问答、等待查询和确认轮都先采纳有效答复；明确要求中断或直接返回时收尾。',
    ],
}, boundary_limits_core=True)

d = maps.Diagram('deep-discuss 执行流程', '先查证、再提问，按答复决定续问、确认或收尾')
inputs = d.box(140, 140, 260, 70, '读取输入与规则', '缺话题时询问并等待实际答复', shape='pill', role='peach')
early = d.box(550, 140, 240, 70, '按已给内容收尾', '校验补充内容并保留有效结论', shape='pill')
valid = d.box(140, 250, 260, 90, '内容与场景有效？', shape='diamond', role='apricot')
invalid = d.box(550, 260, 240, 70, '参数验证失败', '说明读取异常或无效场景', shape='pill', role='bad')
scope = d.box(140, 380, 260, 70, '限定本次事项', '合并所选场景 · 识别重聊影响')
facts = d.box(140, 520, 260, 70, '查证事实后组批', '依赖查询的题等待 · 独立题可问')

ordinary = d.box(140, 670, 260, 90, '有可问的普通题？', shape='diamond', role='apricot')
query = d.box(140, 830, 260, 90, '还有查询未完成？', shape='diamond', role='apricot')
pending = d.box(140, 990, 260, 90, '有待确认条目？', shape='diamond', role='apricot')
ask = d.box(550, 680, 240, 70, '提出或续问普通题', '新轮取四题，不足取实际数')
wait = d.box(550, 840, 240, 70, '等待查询或用户指令', '查明即写入项目记忆并更新事实')
confirm = d.box(550, 1000, 240, 70, '分组确认', '每个非空组一题 · 同轮最多三题')
absorb = d.box(860, 840, 220, 70, '处理已收到的信息', '采纳有效答复 · 更新受影响事项')
stop = d.box(1150, 830, 260, 90, '用户要求收尾？', shape='diamond', role='apricot')
remaining = d.box(1150, 510, 260, 90, '原普通批还有题？', shape='diamond', role='apricot')
result = d.box(530, 1160, 400, 78, '返回讨论结果', '按确认顺序从 1 编号 · 汇总中断原因与全部异常', shape='pill', role='key')

d.edge(inputs, early, '补问时要求收尾', src='R', dst='L')
d.edge(inputs, valid, src='B', dst='T')
d.edge(valid, invalid, '无效', src='R', dst='L')
d.edge(valid, scope, '有效', src='B', dst='T')
d.edge(scope, facts, src='B', dst='T')
d.edge(facts, ordinary, src='B', dst='T')
for decision, interaction in [(ordinary, ask), (query, wait), (pending, confirm)]:
    d.edge(decision, interaction, '有', src='R', dst='L')
d.edge(ordinary, query, '无', src='B', dst='T')
d.edge(query, pending, '无', src='B', dst='T')
d.edge(pending, result, '无，讨论结束', src='B', dst='L', points=[(270, 1199)])

d.edge(ask, absorb, src='R', dst='T', points=[(970, 715)])
d.edge(wait, absorb, src='R', dst='L')
d.edge(confirm, absorb, src='R', dst='B', points=[(970, 1035)])
d.edge(absorb, stop, src='R', dst='L')
d.edge(stop, result, '直接返回或中断', src='B', dst='R', points=[(1280, 1199)])
d.edge(stop, remaining, '继续', src='R', dst='R', points=[(1480, 875), (1480, 555)])
d.edge(remaining, ask, '有，先续问原题号，再取同批下一轮', src='B', dst='T', points=[(1280, 630), (670, 630)])
d.edge(remaining, facts, '无，重新查证和组批', src='L', dst='R')

panel_y = maps.note_panel(d, 860, 140, 660, '查证与确认', [
    '先核对已有事实和本地资料。查不到就派子代理查官方资料，仍未知才出事实题。',
    'C、D、T 分别标识拟定、事实、推断条目。同组可逐条批准，剩余条目继续待确认。',
])
maps.note_panel(d, 860, panel_y + 24, 660, '离开讨论时', [
    '主动中断返回“成功＝否”并注明所在步骤。直接返回时，按问题和必要结论的状态判定。',
    '结论表依次列出编号、标题、内容、来源、备注。即使成功也返回全部已记录异常。',
])
d.legend(140, 1280, [('peach', '起点'), ('lav', '处理'), ('apricot', '判断'), ('bad', '参数失败'), ('key', '讨论结果')])
d.footer(140, 1318, '左侧依次判断普通问题、查询和待确认项。右侧按用户答复决定继续或收尾。', w=1380)
maps.save_and_export(d, 'skill-deep-discuss-flow')
