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
    'subtitle': '场景限定事项，事实决定哪些结论仍然成立，用户决定哪些条目获批',
    'input': ('讨论输入', '场景 · 讨论内容 · 要求'),
    'rules': ('持续生效的规则', '要求 > 路径 > 项目 > 全局'),
    'core': ('事项与结论', '事实依赖 · 待批准项 · 已确认顺序'),
    'process': ('查证与提问', '追查新依赖 · 登记事实项 · 重判后题'),
    'boundary': ('场景与影响', '所选场景范围 · 重聊及受影响事项'),
    'result': ('结果与去向', '讨论场景 · 结论表 · 其他场景内容 · 原因'),
    'notes': [
        '缺话题先问。所选场景合并讨论，重聊只纳入指定和受影响的事项。',
        '先查本地依据，再由子代理查官方资料。查明渠道后如果还需查渠道上限，接着查。等待时可以问独立题。',
        '项目记忆同时保存问题、适用条件和答案。收到回执即登记需要用户批准的 D 项，纯背景事实只更新依据。',
        '前提变化时暂缓依赖它的结论和待批准项。复查仍支持原决定时恢复原位，出现矛盾时撤销并追问。',
        '漏答沿用原 Q 号。提前批准只在仍有后题依赖时继续问，依赖消失的条目回到集中确认。',
        '普通轮默认四题。确认轮按 C、D、T 各组一题，默认同轮问完；明确的题数要求按适用范围覆盖。',
        '连续两次明确本期不处理，记录其决定。只表示同意保留原来源，明确改法记为用户。',
        '收尾先采纳有效答复并核对事实前提。按确认顺序返回有效结论，主动中断同时保留所在步骤和全部异常。',
    ],
}, boundary_limits_core=True)

d = maps.Diagram('deep-discuss 执行流程', '从必要事实到逐项批准，沿答复判断续问或收尾')
inputs = d.box(140, 140, 260, 70, '读取输入与规则', '缺话题时询问并等待实际答复', shape='pill', role='peach')
no_topic = d.box(550, 140, 240, 70, '话题尚未确定', '返回未完成，保留中断原因和异常', shape='pill', role='key')
early = d.box(550, 380, 240, 70, '按补充内容收尾', '先落实答复，核对当前有效结论', shape='pill', role='key')
valid = d.box(140, 250, 260, 90, '内容与场景有效？', shape='diamond', role='apricot')
invalid = d.box(550, 260, 240, 70, '参数验证失败', '合并中断步骤、校验错误和已有异常', shape='pill', role='bad')
scope = d.box(140, 380, 260, 70, '限定本次事项', '合并所选场景 · 识别重聊影响')
facts = d.box(140, 520, 260, 70, '核对前提，追查新依赖', '先查本地，需查官方即派出查询')
batch = d.box(550, 520, 240, 70, '筛选原题或组新批', '漏答沿用原号 · 复核提前批准条件')

ordinary = d.box(140, 670, 260, 90, '有可问的普通题？', shape='diamond', role='apricot')
query = d.box(140, 830, 260, 90, '还有查询未完成？', shape='diamond', role='apricot')
pending = d.box(140, 990, 260, 90, '有待确认条目？', shape='diamond', role='apricot')
ask = d.box(550, 680, 240, 70, '提出或续问普通题', '按本轮规则取题 · 默认四题')
wait = d.box(550, 840, 240, 70, '等待回执或用户指令', '回执即登记需要批准的事实项')
confirm = d.box(550, 1000, 240, 70, '按 C、D、T 分组确认', '每组一题 · 按本轮规则展示')
absorb = d.box(860, 840, 220, 70, '处理已收到的信息', '采纳有效答复 · 更新受影响事项')
stop = d.box(1150, 830, 260, 90, '用户要求收尾？', shape='diamond', role='apricot')
result = d.box(530, 1160, 400, 78, '核对依据，返回有效结论', '按确认顺序编行号 · 汇总中断步骤和全部异常', shape='pill', role='key')

d.edge(inputs, no_topic, '未给话题并要求收尾', src='R', dst='L')
d.edge(inputs, valid, '已给内容或路径', src='B', dst='T')
d.edge(valid, invalid, '无效', src='R', dst='L')
d.edge(valid, scope, '有效', src='B', dst='T')
d.edge(scope, early, '补问时要求收尾', src='R', dst='L')
d.edge(scope, facts, '继续讨论', src='B', dst='T')
d.edge(facts, batch, src='R', dst='L')
d.edge(batch, ordinary, src='B', dst='T', points=[(670, 625), (270, 625)])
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
d.edge(stop, facts, '继续，重新核对依据', src='R', dst=(0.75, 0), points=[(1480, 875), (1480, 475), (335, 475)])

panel_y = maps.note_panel(d, 860, 140, 660, '查证与确认', [
    '本地与官方回执均按问题、条件、答案写记忆。仍未知才问用户，同条件只查一次。',
    '前提改变即停用旧查询。相关结论和待批准项暂缓，全部依据重新成立后恢复原位。',
])
maps.note_panel(d, 860, panel_y + 24, 660, '离开讨论时', [
    '必要事实待查或条目待批准，直接返回记为未完成。收尾只核对前提。',
    '主动中断记为失败。补问话题时中断又遇到文件错误，两种原因一起返回。',
])
d.legend(140, 1280, [('peach', '起点'), ('lav', '处理'), ('apricot', '判断'), ('bad', '参数失败'), ('key', '讨论结果')])
d.footer(140, 1318, '左侧依次判断普通问题、查询和待确认项。右侧按用户答复决定继续或收尾。', w=1380)
maps.save_and_export(d, 'skill-deep-discuss-flow')
