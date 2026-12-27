#!/usr/bin/env python3
"""生成 start-flow 的逻辑地图和流程图，以及 README 用的「一次需求怎么走」。"""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path


path = Path(__file__).with_name('skill-logic-maps.py')
spec = spec_from_file_location('skill_logic_maps', path)
maps = module_from_spec(spec)
spec.loader.exec_module(maps)

SKILL_ASSETS = Path(__file__).resolve().parent
DOC_ASSETS = SKILL_ASSETS.parents[1] / 'assets'


def save(diagram, folder: Path, stem: str) -> None:
    """保存源图并导出 PNG。全程说明已画在图里，不用 skill-logic-maps.py 的公共说明框：start-flow 没有规则约定。"""
    source = folder / f'{stem}.drawio'
    diagram.save(str(source))
    diagram.export(str(source), str(folder / f'{stem}.png'), scale=diagram.scale_for(4000))


OVERALL_NOTES = [
    '主会话按 tech-leader 的职责主导，到返回时释放。',
    '流程文件只由主会话读写，后台子任务不知道有这份文件。',
    '异常随过程记录、返回时一起带上，流程照常完成时也可能有。',
]


def logic_map() -> None:
    d = maps.Diagram('start-flow 逻辑地图', '流程文件记住进度，派发和返回都围着它转，定不了的才问用户')
    maps.note_panel(d, 70, 120, 1150, '主导角色、流程文件与异常列表 · 全程适用', OVERALL_NOTES)

    content = d.box(70, 320, 290, 78, '内容与意图', '新需求 · 继续 · 变更 · 暂停 · 终止 · 无', role='lav')
    progress = d.box(70, 530, 290, 78, '流程进度', '没有 · 进行中 · 已完成 · 已终止', role='apricot')
    core = d.box(490, 415, 280, 100, '任务清单和轮次', '一个分支一份流程文件\n返修、变更、分段都是追加轮次', role='key', size=16)
    dispatch = d.box(900, 300, 320, 78, '派发轮次', '等的都等到了才派 · 主任务当场做 · 后台续派', role='lav')
    skills = d.box(900, 470, 320, 78, '各技能执行', '讨论 · 出稿 · 写文档 · 实现 · 测试 · 审查 · 提交', role='lav')
    returned = d.box(900, 640, 320, 78, '处理返回', '一次一条 · 写回状态 · 得出下一步', role='lav')
    confirm = d.box(490, 820, 280, 78, '停下等确认', '首聊方案 · 确认提交 · 主会话定不了的', role='apricot')
    result = d.box(70, 820, 290, 78, '返回', '流程进度 · 异常列表 · 总结', role='mint')

    d.edge(content, core, '决定走哪条路', src='R', dst=(0, 0.3), points=[(425, 359), (425, 445)])
    d.edge(progress, core, '决定从哪接着', src='R', dst=(0, 0.7), points=[(425, 569), (425, 485)])
    d.edge(core, dispatch, '定位能派的', src=(1, 0.3), dst='L', points=[(835, 445), (835, 339)])
    d.edge(dispatch, skills, '派出', src='B', dst='T')
    d.edge(skills, returned, '交回', src='B', dst='T')
    d.edge(returned, core, '写回、追加轮次', src='L', dst=(1, 0.7), points=[(835, 679), (835, 485)])
    d.edge(returned, confirm, '定不了的', src='B', dst='R', points=[(1060, 859)])
    d.edge(confirm, core, '按答复写入', src=(0.7, 0), dst=(0.7, 1))
    d.edge(core, result, '完成、停下或中断', src=(0.3, 1), dst='T', points=[(574, 740), (215, 740)])

    bottom = maps.note_panel(d, 70, 960, 1150, '读图要点 · 条件与处理', [
        '入口：意图和流程进度两样合起来对表。一句话带着几个意图的，先按组合意图处理。没有流程却要继续或变更，先问切分支还是开新流程。',
        '首聊：新需求都先过 deep-discuss，聊完把方案、需求名、分支、档位一次交用户确认，确认前不切分支、不建文件。',
        '档位：看动没动业务逻辑、改法几种、涉及几个模块，方案超过 10 条、30 条的再往上定。简单档不写文档；一般档都聊完后写进一份；复杂档需求、技术、UI、测试各一份。',
        '轮次：待派发、已派发、已返回、已取消。一个任务同一时间只有一轮在跑。做完的不改，变动追加新的一轮。',
        '内容有变动：没派出的换掉改到的那几处，正在跑的更新入参并发消息，做完的并进还没派出的那一轮，没有才追加，只写这次变了什么。',
        '返修：测试有缺陷、审查不通过都给实现追加一轮，改完回归、再审。连着没通过超过上限（简单 2、一般 3、复杂 5）才问用户。',
        '中途交回：后台子任务拿不准的攒到一起交回，主会话先定，定不了的问用户。答复发给原来的实例，这一轮保持已派发。',
        '中断：处理结果是中断的什么都不写，这一轮保持已派发，流程保持进行中，下次继续时接上。',
        '过程记录六样（决策、未按方案执行、误报的缺陷、跳过没修的缺陷、跳过没解决的意见、停派的文档）存进流程文件顶层的 records。',
    ])
    d.legend(70, bottom + 24, [('key', '核心对象'), ('lav', '输入与处理'), ('apricot', '进度与确认'), ('mint', '返回')])
    d.footer(70, bottom + 58, '读图：左侧两样决定怎么进来；右侧自上而下是一轮的派出和交回，写回清单后再派下一轮。', w=1150)
    save(d, SKILL_ASSETS, 'skill-start-flow-logic')


def flowchart() -> None:
    d = maps.Diagram('start-flow 流程图', '先认出怎么进来，再循环「派发 → 等交回 → 处理返回」，直到清单完成或停下')
    maps.note_panel(d, 140, 120, 1230, '主导角色、流程文件与异常列表 · 全程适用', OVERALL_NOTES)

    start = d.box(580, 310, 280, 52, '读取内容', '没给就从当前对话里取', shape='pill', role='peach')
    readable = d.box(580, 410, 280, 88, '内容和当前分支读得到？', shape='diamond', role='apricot')
    unread = d.box(1040, 422, 260, 64, '中断', '不是 git 仓库、游离 HEAD 也算读不到', role='bad')
    detect = d.box(580, 550, 280, 68, '查流程进度，识别意图', '当前分支的流程文件 · 这次说的内容')
    ask = d.box(140, 550, 260, 68, '问用户怎么走', '没说要做什么 · 没有流程却要继续或变更', role='apricot')
    d.edge(start, readable, src='B', dst='T')
    d.edge(readable, unread, '否', src='R', dst='L')
    d.edge(readable, detect, '是', src='B', dst='T')
    d.edge(detect, ask, '定不了', src=(0, 0.25), dst=(1, 0.25))
    d.edge(ask, detect, '按答复再识别', src=(1, 0.75), dst=(0, 0.75))

    first = d.box(140, 740, 260, 68, '首聊', 'deep-discuss 聊清 · 起需求名、分支，定档位')
    change = d.box(440, 740, 260, 68, '发起变更', '没定的先聊 · 说清楚的落到轮次')
    resume = d.box(740, 740, 260, 68, '接上中断的轮次', '派出过没交回的，续派原来的实例')
    halt = d.box(1040, 740, 260, 68, '暂停或终止', '暂停等在跑的交回 · 终止马上停掉', role='mint')
    d.edge(detect, first, '新需求', src=(0.1, 1), dst='T', points=[(608, 660), (270, 660)], label_offset=0.1)
    d.edge(detect, change, '变更', src=(0.37, 1), dst='T', points=[(683.6, 695), (570, 695)], label_offset=0)
    d.edge(detect, resume, '继续', src=(0.63, 1), dst='T', points=[(756.4, 695), (870, 695)], label_offset=0)
    d.edge(detect, halt, '暂停、终止', src='R', dst='T', points=[(1170, 584)], label_offset=-0.3)

    agree = d.box(140, 860, 260, 88, '用户确认方案？', shape='diamond', role='apricot')
    build = d.box(140, 1010, 260, 68, '切分支，建流程文件', '按档位排出任务清单')
    dispatch = d.box(580, 1130, 280, 68, '派发能派的轮次', '先接上中断的 · 等的任务都完成 · 一个任务一次一轮', role='key')
    d.edge(first, agree, src='B', dst='T')
    d.edge(agree, first, '改方案', src='L', dst='L', points=[(90, 904), (90, 774)])
    d.edge(agree, build, '确认', src='B', dst='T')
    d.edge(build, dispatch, src='B', dst='L', points=[(270, 1164)])
    d.edge(change, dispatch, src='B', dst=(0.25, 0), points=[(570, 1090), (650, 1090)])
    d.edge(resume, dispatch, src='B', dst=(0.75, 0), points=[(870, 1090), (790, 1090)])

    commit = d.box(580, 1260, 280, 88, '轮到提交推送？', shape='diamond', role='apricot')
    submit = d.box(1040, 1260, 260, 88, '用户确认提交？', shape='diamond', role='apricot')
    wait = d.box(580, 1410, 280, 68, '执行技能，等一条交回', '主任务当场做 · 后台子任务做完交回')
    handle = d.box(580, 1540, 280, 68, '处理返回', '按技能各自的处理 · 写回并得出下一步')
    broken = d.box(1040, 1542, 260, 64, '中断', '这一轮保持已派发，下次继续时接上', role='bad')
    done = d.box(580, 1670, 280, 88, '清单都已完成？', shape='diamond', role='apricot')
    end = d.box(580, 1820, 280, 64, '返回，释放主导', '流程进度 · 异常列表 · 总结', shape='pill', role='key')
    d.edge(dispatch, commit, src='B', dst='T')
    d.edge(commit, submit, '是', src='R', dst='L')
    d.edge(submit, dispatch, '要改，按变更处理', src='T', dst='R', points=[(1170, 1164)])
    d.edge(commit, wait, '否', src='B', dst='T')
    d.edge(submit, wait, '确认', src='B', dst='R', points=[(1170, 1444)])
    d.edge(wait, handle, src='B', dst='T')
    d.edge(handle, broken, '处理不下去', src='R', dst='L')
    d.edge(handle, done, src='B', dst='T')
    d.edge(done, dispatch, '否，接着派', src='L', dst=(0, 0.75), points=[(500, 1714), (500, 1181)])
    d.edge(done, end, '是', src='B', dst='T')
    d.edge(submit, end, '先不提交', src='R', dst=(1, 0.3), points=[(1335, 1304), (1335, 1839.2)], label_offset=-0.6)
    d.edge(halt, end, src='R', dst=(1, 0.7), points=[(1370, 774), (1370, 1864.8)])

    left, right, width = 140, 770, 600
    top = 1950
    a = maps.note_panel(d, left, top, width, '入口 · 意图和流程进度对表', [
        '新需求：后台还有任务在跑就不开，告诉用户原因，接着跑当前流程；没有在跑的就首聊。',
        '继续：进行中直接接上；已终止的改回进行中再接上；已完成的问这次要做什么。',
        '变更：没定的先聊清，说清楚的落到轮次；已完成、已终止的聊完再看，和这条流程有关才重新打开，无关按新需求走。',
        '组合意图：带暂停的先做别的、流程文件写完再暂停；终止混着变更或继续先问；终止加新需求先终止再开；新需求、继续、变更混在一起的按变更。',
    ])
    b = maps.note_panel(d, right, top, width, '首聊确认后', [
        '改方案就接着聊，并进方案再确认；换分支、换档位照用户说的用；不做了就中断。',
        '目标分支上已有流程文件，问用户换一个分支还是接着跑那份。',
        '一般、复杂档首聊没聊技术的，清单先只排讨论；技术聊完再确认一次技术方案、档位、项目，之后排其余任务。',
    ])
    top = max(a, b) + 24
    a = maps.note_panel(d, left, top, width, '清单跟着档位走', [
        '简单：实现 → 代码审查 → 提交推送，动了业务逻辑或用户要求测的在实现后面排执行测试；只聊测试或审查的只排对应的那一项。',
        '一般、复杂：聊需求、技术、UI、测试、CR 方案，写文档，每个项目一个实现，再测试、审查、写总结、提交推送。',
        '一般档的文档都聊完后写一次，出稿用户提到才排；复杂档聊完一场写一份（CR 方案并进技术部分），有页面就出稿。',
        '实现不等文档；没有页面就去掉聊 UI、写 UI 文档、出稿。',
    ])
    b = maps.note_panel(d, right, top, width, '处理返回之后往哪走', [
        '实现都做完 → 执行测试 → 代码审查 → 写总结（简单档没有）→ 提交推送。代码没再改过的不重测、不重审；修过缺陷的照样回归，审查没通过的照样再审。',
        '有缺陷、审查不通过 → 给实现追加一轮，改完回归、再审；连着超过上限才问用户。',
        '没有能派的、也没有在跑的，清单又没完成 → 中断，写明每一轮不能派的原因。',
        '用户中途说话 → 重新识别意图：要改的按变更，只是问问题的答完接着跑。',
    ])
    bottom = max(a, b)
    d.legend(140, bottom + 24, [('peach', '起点'), ('lav', '处理'), ('apricot', '判断、问用户'), ('bad', '中断'), ('mint', '按要求停下'), ('key', '循环入口与返回')])
    d.footer(140, bottom + 58, '读图：上半部分认出怎么进来；中间新需求、变更、继续三条路汇到派发；下半部分循环到清单完成，右侧两条线提前返回。', w=1230)
    save(d, SKILL_ASSETS, 'skill-start-flow-flow')


def readme_flow() -> None:
    """给第一次用的人看：README 里会缩小显示，节点说明用大一号的字。"""
    import drawio_kit
    tokens = dict(drawio_kit.TOKENS)
    drawio_kit.TOKENS.update(node_size=16, sub_size=13, band_size=16, edge_label_size=14)
    d = maps.Diagram('一次需求怎么走', '先聊清楚、你点头，再按档位做完；橙色的地方会停下来等你')

    # 「这一档没有」的卡片用底色填充：默认的浅灰压缩减色后会并进分层带的底色
    _, stroke, font = d.t.roles['pending']
    d.t.roles['pending'] = (d.t.bg, stroke, font)

    label_w, col_w, gap = 110, 330, 20
    left = 40
    cols = [left + label_w + gap + i * (col_w + gap) for i in range(3)]
    width = cols[2] + col_w + gap - left
    mid = cols[1] + col_w / 2

    start = d.box(mid - 165, 120, 330, 64, '调起入口技能，说要做什么', '比如「订单列表加一个导出按钮」', shape='pill', role='peach')
    detect = d.box(mid - 165, 230, 330, 68, '看当前分支做到哪了、你想干什么', '新需求，还是接着之前的')
    existing = d.box(cols[2], 214, col_w, 100, '已经有流程', '接着做、改内容：从停下的地方往下走\n先停一下：等手上的做完再停\n不做了：马上停', role='mint')
    talk = d.box(mid - 165, 350, 330, 68, '聊清楚要做什么', '一批一批提问，顺便看改动有多大')
    agree = d.box(mid - 165, 470, 330, 76, '停下：确认方案、分支、档位', '可以改方案、换分支、换档位，也可以不做', role='apricot')
    d.edge(start, detect, src='B', dst='T')
    d.edge(detect, existing, src='R', dst='L')
    d.edge(detect, talk, '新需求', src='B', dst='T')
    d.edge(talk, agree, src='B', dst='T')

    # 档位表头：三列对应三档
    head_y = 620
    heads = []
    for x, name, sub in zip(cols, ('简单', '一般', '复杂'), ('不动业务逻辑的小改，或者只动一个原有模块', '动两三个模块的业务逻辑，或者从零做一个', '动四个模块起的业务逻辑，或者从零做两个起')):
        heads.append(d.box(x, head_y, col_w, 64, name, sub, role='key', size=18, sub_color=d.t.bg))
    d.edge(agree, heads[0], '按档位往下做', src='L', dst='T', points=[(cols[0] + col_w / 2, 508)], label_offset=-0.2)
    d.edge(agree, heads[1], src='B', dst='T')
    d.edge(agree, heads[2], src='R', dst='T', points=[(cols[2] + col_w / 2, 508)])

    rows = [('tech', '聊技术', None, 104), ('work', '同时做', '不用互相等的\n一起往前走', 268), ('test', '测试', None, 104),
            ('review', '代码审查', None, 104), ('summary', '总结', None, 104)]
    y = head_y + 64 + 36
    tops = {}
    for key, label, sub, h in rows:
        d.band(left, y, width, h, label, sub, label_w=label_w)
        tops[key] = (y, h)
        y += h + 36
    end_y = y

    def cell(key: str, col: int, title: str, sub: str | None = None, role: str = 'lav', x: float = 0, w: float = col_w) -> str:
        """在某一行某一列里放一张卡片，竖向居中。"""
        top, h = tops[key]
        return d.box(cols[col] + x, top + 16, w, h - 32, title, sub, role=role, dashed=role == 'pending')

    # 简单档：确认后直接做，实现和测试在当前会话里，只有代码审查派到后台
    skip_tech = cell('tech', 0, '不再聊', '要定的已经定了', role='pending')
    top, h = tops['work']
    simple_work = d.box(cols[0], top + 98, col_w, 72, '实现', '当前会话里改完并自测 · 不写文档')
    chain = {0: [heads[0], skip_tech, simple_work]}
    for col, doc, design in ((1, '全部写进一份，都聊完后写一次', '设计稿你提到要出才出'), (2, '需求、技术、UI、测试各写一份', '有页面的要出设计稿')):
        half = 150
        tech = cell('tech', col, '聊技术方案', '聊过就跳过这两步', w=half)
        recheck = cell('tech', col, '停下：再确认', '技术方案、档位', role='apricot', x=col_w - half, w=half)
        d.edge(tech, recheck, src='R', dst='L')
        box = d.group(cols[col], top + 12, col_w, h - 24, dashed=True, fill=d.t.bg)
        for i, (title, sub) in enumerate([
            ('接着聊 UI、测试、审查方案', '聊完就往下，不再停'),
            ('写文档', doc),
            ('实现', f'每个项目一个任务 · {design}'),
        ]):
            d.box(cols[col] + 14, top + 24 + i * 75, col_w - 28, 66, title, sub)
        d.edge(heads[col], tech, src=(75 / col_w, 1), dst='T')
        d.edge(recheck, box, src='B', dst=((col_w - half / 2) / col_w, 0))
        chain[col] = [box]
    for col, limit in enumerate((2, 3, 5)):
        test_sub, review_sub = f'没过就修了再测，最多连修 {limit} 轮', f'要改的改完重测、再审，最多 {limit} 轮'
        if col == 0:
            test_sub, review_sub = f'默认不测，动了业务逻辑或你要求才测\n当前会话里测，最多连修 {limit} 轮', f'派到后台审，{review_sub}'
        chain[col].append(cell('test', col, '测试', test_sub))
        chain[col].append(cell('review', col, '代码审查', review_sub))
    chain[0].append(cell('summary', 0, '不写总结', None, role='pending'))
    chain[1].append(cell('summary', 1, '写总结', '补进那一份文档的最后'))
    chain[2].append(cell('summary', 2, '写总结', '单独一份'))
    for nodes in chain.values():
        for source, target in zip(nodes, nodes[1:]):
            d.edge(source, target, src='B', dst='T')

    submit = d.box(mid - 165, end_y + 30, 330, 76, '停下：确认提交', '看改了什么、交哪些文件；可以先不交、接着改', role='apricot')
    push = d.box(mid - 165, end_y + 152, 330, 60, '提交并推送')
    end = d.box(mid - 165, end_y + 258, 330, 68, '流程结束', '告诉你做了什么、提交号、没按方案做的', shape='pill', role='key', sub_color=d.t.bg)
    d.edge(chain[0][-1], submit, src='B', dst='L', points=[(cols[0] + col_w / 2, end_y + 68)])
    d.edge(chain[1][-1], submit, src='B', dst='T')
    d.edge(chain[2][-1], submit, src='B', dst='R', points=[(cols[2] + col_w / 2, end_y + 68)])
    d.edge(submit, push, '确认', src='B', dst='T')
    d.edge(push, end, src='B', dst='T')

    maps.note_panel(d, cols[2], end_y + 152, col_w, '另外还会问你', [
        '连着修了几轮还不过：继续修还是跳过',
        '设计稿往哪个方向做',
        '它自己定不了、解决不了的',
    ])
    maps.note_panel(d, left, end_y + 152, cols[0] + col_w - left, '不一定从头走', [
        '只想测试、只想审查代码也可以，聊完直接做那一项',
        '中途随时能说要改、先停、不做了',
    ])
    bottom = end_y + 350
    d.legend(left, bottom, [('peach', '你来发起'), ('lav', '它来做'), ('apricot', '停下等你'), ('mint', '接着之前的'), ('pending', '这一档没有')])
    save(d, DOC_ASSETS, 'readme-flow')
    drawio_kit.TOKENS.clear()
    drawio_kit.TOKENS.update(tokens)


if __name__ == '__main__':
    logic_map()
    flowchart()
    readme_flow()
