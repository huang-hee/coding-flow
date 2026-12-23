#!/usr/bin/env python3
"""生成 design-ui 的逻辑地图和流程图。"""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path


path = Path(__file__).with_name('skill-logic-maps.py')
spec = spec_from_file_location('skill_logic_maps', path)
maps = module_from_spec(spec)
spec.loader.exec_module(maps)

OVERALL_TITLE = '规则约定与异常列表 · 全程适用'
OVERALL_NOTES = [
    '规则按「要求 > 路径 > 项目 > 全局」合并，和这次出稿无关的不并入；与默认做法冲突时以规则为准，拿不准的按默认做法。',
    '异常随过程记录、返回时一起带上，成功时也可能有。',
    '图中不逐项展开；具体覆盖条件、记录方式和返回要求，以技能正文为准。',
]


def save(diagram, stem: str) -> None:
    """保存源图并导出 PNG。全程说明已画在图里，不用 skill-logic-maps.py 的公共说明框：它的宽度固定，和这两张图对不齐。"""
    source = maps.OUT / f'{stem}.drawio'
    diagram.save(str(source))
    diagram.export(str(source), str(maps.OUT / f'{stem}.png'), scale=diagram.scale_for(4000))


def logic_map() -> None:
    d = maps.Diagram('design-ui 逻辑地图', '设计稿清单记住每个页面出到哪、确认没有，出稿和确认都围着它转')
    maps.note_panel(d, 70, 120, 1150, OVERALL_TITLE, OVERALL_NOTES)

    source = d.box(70, 320, 290, 78, '内容与要求', '需求 · UI 方案结论 · 诉求 · 要改的设计稿', role='lav')
    mode = d.box(70, 470, 290, 78, '出稿方式', '新出 · 改稿', role='apricot')
    info = d.box(70, 620, 290, 90, '出稿信息', '工具和交付方式 · 页面和状态\n参考页 · 代表页 · 位置', role='lav')
    core = d.box(490, 454, 280, 110, '设计稿清单', '每条：页面 · 页面状态 · 位置 · 确认情况\n未出 · 待确认 · 已确认 · 不出', role='key', size=16)
    lead = d.box(870, 320, 300, 78, '代表页定方向', '新出时单独作为第一批 · 其余页面沿用它', role='apricot')
    draw = d.box(870, 470, 300, 78, '分批出稿', '同一条操作路径放一批 · 改稿一批出完', role='lav')
    show = d.box(870, 620, 300, 78, '自查，给调用者看', '位置和打开方式 · 出了哪些 · 改了哪几处', role='lav')
    reply = d.box(870, 770, 300, 78, '按答复处理', '确认 · 调整 · 不用出 · 停下', role='apricot')
    scope = d.box(490, 930, 280, 78, '超出调整列表', '设计稿表达不全的调整：原来、现在怎么定', role='mint')
    result = d.box(70, 930, 290, 78, '返回', '工具和交付方式 · 设计稿清单 · 超出内容的调整', role='mint')

    d.edge(source, mode, '判定', src='B', dst='T')
    d.edge(mode, info, '决定哪些沿用、哪些要定', src='B', dst='T')
    d.edge(info, core, '批准后建清单', src='R', dst='L', points=[(425, 665), (425, 509)])
    d.edge(core, draw, '取未出的', src='R', dst='L')
    d.edge(lead, draw, '定下方向', src='B', dst='T')
    d.edge(draw, show, '出完一批', src='B', dst='T')
    d.edge(show, reply, '记待确认，等回复', src='B', dst='T')
    d.edge(reply, show, '改完再看', src='R', dst='R', points=[(1195, 809), (1195, 659)])
    d.edge(reply, core, '更新确认情况', src='L', dst=(0.75, 1), points=[(700, 809)])
    d.edge(reply, scope, '超出内容的记一条', src='B', dst='R', points=[(1020, 969)])
    d.edge(scope, result, '随结果返回', src='L', dst='R')
    d.edge(core, result, '没有未出、待确认，或中断', src=(0.25, 1), dst='T', points=[(560, 780), (215, 780)])

    bottom = maps.note_panel(d, 70, 1070, 1150, '读图要点 · 条件与处理', [
        '出稿方式：内容里带了已有设计稿的位置和要改的地方是改稿，其余是新出。',
        '出稿信息：先从内容、要求里取，再从上下文和历史对话里取；都取不到的拟定一个，进拟定清单，一次列给调用者批准。',
        '改稿：工具和交付方式、位置沿用已有设计稿的，参考页就是已有设计稿；只取受影响的页面，不定代表页。',
        '不进拟定清单：项目里没有可参考的页面，参考页记为无；只有一个页面，它就是代表页。设计稿不是本地文件就不定位置。',
        '定方向：代表页的整体布局定不下来、有两种以上说得通的做法，或者参考页为无，先用文字讲两到三个方向让调用者选。',
        '自查：环境里能渲染并截图才做，修掉内容溢出或被截断、文案和内容不一致、页面状态缺漏；做不了就说明没有自查。',
        '确认：要明确说可用才算，「继续」「嗯」和没有回答都再问一次；调整不限次数，已确认的页面又提调整就改回待确认。',
        '超出内容的调整：改掉了内容里已定的交互方式、业务逻辑、功能范围，或者加了新功能；拿不准算不算的按算。只改长相的不算。',
        '返回：没有中断，并且清单里有已确认的页面才算成功；准备、定出稿信息阶段中断时，结果数据为空对象。',
    ])
    d.legend(70, bottom + 24, [('key', '核心对象'), ('lav', '输入与处理'), ('apricot', '判定、方向与确认'), ('mint', '返回的结果')])
    d.footer(70, bottom + 58, '读图：左侧自上而下定出要出哪些页面；右侧自上而下是一批稿的出稿和确认，结果写回清单后再出下一批。', w=1150)
    save(d, 'skill-design-ui-logic')


def flowchart() -> None:
    d = maps.Diagram('design-ui 流程图', '左边定下出什么、怎么出，右边一批一批出稿和确认，直到没有未出、待确认的页面')
    left, ask_x, main, side, right = 140, 520, 1080, 1430, 1720
    maps.note_panel(d, left, 120, right - left, OVERALL_TITLE, OVERALL_NOTES)

    top, step = 330, 130

    def row(index: int, height: float) -> float:
        """第 index 行里高 height 的图形的 y：同一行的图形竖向居中对齐。"""
        return top + index * step + (88 - height) / 2

    def mid(index: int) -> float:
        return top + index * step + 44

    def process(x: float, index: int, title: str, sub: str, role: str = 'lav', w: float = 280) -> str:
        return d.box(x, row(index, 68), w, 68, title, sub, role=role)

    def decision(x: float, index: int, title: str) -> str:
        return d.box(x, row(index, 88), 280, 88, title, shape='diamond', role='apricot')

    def stop(x: float, index: int, sub: str) -> str:
        return d.box(x, row(index, 64), 260, 64, '中断，返回', sub, shape='pill', role='bad')

    # 左半：准备、定出稿信息、分批
    start = d.box(left, row(0, 60), 280, 60, '读取内容和要求', '合并规则 · 要求读不到按没给处理', shape='pill', role='peach')
    readable = decision(left, 1, '内容的文件都读得到？')
    unread = stop(ask_x, 1, '读取内容异常')
    found = decision(left, 2, '取得到设计稿相关内容？')
    ask = process(ask_x, 2, '问调用者，等待回复', '设计稿相关内容', role='apricot', w=260)
    mode = process(left, 3, '确定出稿方式', '带了设计稿位置和要改的地方是改稿')
    info = process(left, 4, '定五项出稿信息', '取得到的直接用 · 取不到的进拟定清单')
    drafted = decision(left, 5, '拟定清单不为空？')
    approve = process(left, 6, '请调用者批准，等待回复', '一次列出来 · 改了的按改后的用', role='apricot')
    usable = decision(left, 7, '定下的工具能用？')
    swap = process(ask_x, 7, '问换工具还是停下，等待回复', '告知用不了的原因', role='apricot', w=260)
    broken = stop(ask_x, 6, '<工具>不可用')
    build = process(left, 8, '建设计稿清单，都记未出', '读参考页、组件库、样式变量')
    unsettled = decision(left, 9, '新出，且布局定不下来？')
    direction = process(ask_x, 9, '请调用者选方向，等待回复', '文字讲两到三个 · 布局思路和取舍', role='apricot', w=260)
    split = d.box(left, row(10, 84), 280, 84, '排出各批的先后', '新出：代表页第一批，其余按操作路径分批\n改稿：受影响的页面一批', role='lav')

    d.edge(start, readable, src='B', dst='T')
    d.edge(readable, unread, '否', src='R', dst='L')
    d.edge(readable, found, '是', src='B', dst='T')
    d.edge(found, ask, '否', src='R', dst='L')
    d.edge(ask, start, '按回复重新读取', src='R', dst='R', points=[(840, mid(2)), (840, mid(0))])
    d.edge(found, mode, '是', src='B', dst='T')
    d.edge(mode, info, src='B', dst='T')
    d.edge(info, drafted, src='B', dst='T')
    d.edge(drafted, approve, '是', src='B', dst='T')
    d.edge(drafted, usable, '否', src='L', dst='L', points=[(90, mid(5)), (90, mid(7))])
    d.edge(approve, usable, '批准', src='B', dst='T')
    d.edge(usable, swap, '否', src='R', dst='L')
    d.edge(swap, broken, '停下', src='T', dst='B')
    d.edge(swap, build, '换，没指定就用 HTML 页面', src='B', dst='R', points=[(ask_x + 130, mid(8))], label_offset=0.3)
    d.edge(usable, build, '是', src='B', dst='T')
    d.edge(build, unsettled, src='B', dst='T')
    d.edge(unsettled, direction, '是', src='R', dst='L')
    d.edge(unsettled, split, '否', src='B', dst='T')
    d.edge(direction, split, '选定', src='B', dst=(1, 0.3), points=[(ask_x + 130, row(10, 84) + 25.2)])

    # 右半：一批的出稿和确认
    batch = process(main, 0, '取下一批未出的页面', '前一批都确认完才出', role='key')
    draw = process(main, 1, '做稿', '每个页面一张 · 各页面状态并排')
    shot = decision(main, 2, '环境里能渲染并截图？')
    check = process(main, 3, '自查，修掉查得出的问题', '内容溢出 · 文案不一致 · 状态缺漏')
    show = process(main, 4, '给调用者看，记待确认', '没有自查的说明 · 改过的说明改了哪几处')
    confirm = process(main, 5, '发起确认，等待回复', '明确说可用才算确认', role='apricot')
    halt = decision(main, 6, '不做了或要求直接返回？')
    halted = stop(side, 6, '调用者要求停下 · 带着已有结果')
    clear = decision(main, 7, '有明确表态？')
    update = process(main, 8, '更新确认情况', '可用记已确认 · 不用出记不出 · 要改记待确认')
    change = decision(main, 9, '有要改稿的？')
    revise = process(side, 9, '改稿', '超出内容的存入超出调整列表', w=260)
    pending = decision(main, 10, '还有待确认的页面？')
    rest = decision(main, 11, '还有未出的页面？')
    end = d.box(main, row(12, 64), 280, 64, '返回', '设计稿清单里有已确认的页面就算成功', shape='pill', role='key')

    enter_y = top - 14
    d.edge(split, batch, '开始出稿', src=(1, 0.75), dst='T', points=[(890, row(10, 84) + 63), (890, enter_y), (main + 140, enter_y)])
    d.edge(batch, draw, src='B', dst='T')
    d.edge(draw, shot, src='B', dst='T')
    d.edge(shot, check, '是', src='B', dst='T')
    d.edge(shot, show, '否', src='L', dst='L', points=[(1040, mid(2)), (1040, mid(4))])
    d.edge(check, show, src='B', dst='T')
    d.edge(show, confirm, src='B', dst='T')
    d.edge(confirm, halt, src='B', dst='T')
    d.edge(halt, halted, '是', src='R', dst='L')
    d.edge(halt, clear, '否', src='B', dst='T')
    d.edge(clear, confirm, '否', src='L', dst=(0, 0.7), points=[(1040, mid(7)), (1040, row(5, 68) + 47.6)])
    d.edge(clear, update, '有', src='B', dst='T')
    d.edge(update, change, src='B', dst='T')
    d.edge(change, revise, '是', src='R', dst='L')
    d.edge(revise, shot, '改完重新自查、确认', src='R', dst='R', points=[(right, mid(9)), (right, mid(2))], label_offset=0.7)
    d.edge(change, pending, '否', src='B', dst='T')
    d.edge(pending, confirm, '是', src='L', dst=(0, 0.3), points=[(990, mid(10)), (990, row(5, 68) + 20.4)], label_offset=-0.89)
    d.edge(pending, rest, '否', src='B', dst='T')
    d.edge(rest, batch, '是', src='L', dst='L', points=[(940, mid(11)), (940, mid(0))], label_offset=-0.93)
    d.edge(rest, end, '否', src='B', dst='T')

    width = (right - left - 20) / 2
    notes_y = top + 12 * step + 130
    a = maps.note_panel(d, left, notes_y, width, '定出稿信息 · 取不到时怎么拟定', [
        '工具用 HTML 页面；页面和状态从内容涉及的功能点和现有页面推；参考页找同类或相邻的现有页面；代表页选最能定下方向的一页，写明原因；位置按项目目录结构定。',
        '改稿：工具和交付方式、位置沿用已有设计稿的，参考页就是已有设计稿，页面只取受影响的，不定代表页。',
        '设计稿不是本地文件就不定位置；没有可参考的页面，参考页记为无；只有一个页面，它就是代表页。后两样不进拟定清单。',
        '新出才定方向：内容和参考页定不下代表页的整体布局、有两种以上说得通的做法，或者参考页为无。',
    ])
    b = maps.note_panel(d, left + width + 20, notes_y, width, '答复怎么处理', [
        '「继续」「嗯」或者没有回答都不算确认，再次发起确认。',
        '确认的同时把某些内容交回来定：不用改稿的记已确认，要改稿的记待确认；自行定下的内容写进补充，不进超出调整列表。',
        '已确认的页面又提调整：改回待确认，改完重新确认这一页。',
        '剩下的页面不用出：未出的都记不出，这一批接着确认。',
    ])
    bottom = max(a, b)
    d.legend(left, bottom + 24, [('peach', '起点'), ('lav', '处理'), ('apricot', '判断、停下等调用者'), ('bad', '中断'), ('key', '循环入口与返回')])
    d.footer(left, bottom + 58, '读图：左半自上而下走一遍；右半一批走完再出下一批，左侧三条回线分别是再次确认、这一批接着确认、出下一批。', w=1580)
    save(d, 'skill-design-ui-flow')


if __name__ == '__main__':
    logic_map()
    flowchart()
