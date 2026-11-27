#!/usr/bin/env python3
"""生成工具入参脱敏流程的可编辑 draw.io 源图与高分辨率 PNG。"""

import os
import shutil
import sys
from pathlib import Path


def resolve_kit_root() -> Path:
    env_root = os.environ.get('DIAGRAM_KIT_ROOT')
    candidates = [
        Path(env_root) if env_root else None,
        Path.home() / '.gemini/config/skills/diagram-kit',
        Path.home() / '.agents/skills/diagram-kit',
    ]
    for candidate in candidates:
        if candidate and (candidate / 'scripts/drawio_kit.py').is_file():
            return candidate
    raise FileNotFoundError('未找到 diagram-kit 技能目录，请设置 DIAGRAM_KIT_ROOT')


kit_root = resolve_kit_root()
sys.path.insert(0, str(kit_root / 'scripts'))
from drawio_kit import Diagram  # noqa: E402


def resolve_drawio_cli() -> str | None:
    for cli in ('drawio', '/Applications/draw.io.app/Contents/MacOS/draw.io'):
        if shutil.which(cli) or Path(cli).is_file():
            return cli
    return None


def main() -> None:
    diagram = Diagram('工具入参脱敏', '三个宿主共用一套规则，在工具执行前决定放行原入参还是回传脱敏后的入参')

    start = diagram.box(60, 120, 240, 56, '宿主触发 PreToolUse', role='peach', shape='pill')
    runtime = diagram.box(60, 220, 240, 88, '能找到 node？', role='apricot', shape='diamond')
    fields = diagram.box(60, 372, 240, 72, '提取可脱敏入参', '豁免本地路径与编辑旧值匹配字段', role='lav')
    changed = diagram.box(60, 492, 240, 88, '发生实际替换？', role='apricot', shape='diamond')
    redact = diagram.box(60, 644, 240, 72, '替换为固定占位符', '按宿主协议返回改写后的入参', role='key')

    missing = diagram.box(390, 228, 220, 72, '跳过脱敏', '无阻塞放行原入参', role='mint')
    clean = diagram.box(390, 500, 220, 72, '保留原入参', '原有权限策略继续生效', role='mint')
    end = diagram.box(700, 644, 210, 72, '宿主继续处理调用', role='peach', shape='pill')

    panel_bottom = diagram.panel(960, 120, 320, '无阻塞启动与单入口', [
        'Claude 采用原生 Exec form 配合 onFailure: continue。',
        'Codex 按平台探测 node，缺失时静默退出 0。',
        'Antigravity 用双栖脚本兜底输出 allow，不污染 stdout。',
        '有 node 时三端统一进入 scripts/redline-hook.mjs。',
    ])
    diagram.panel(960, panel_bottom + 24, 320, '脱敏与豁免边界', [
        '占位符固定为 __REDACTED_<RULE_ID>__，显式跳过已脱敏串。',
        '仅内置本地工具的指定路径与旧值匹配字段可豁免；MCP 工具全扫。',
        '仅当替换前后文本不等时返回改写结构，不附加自动批准权限。',
    ])

    for source, target, label in [
        (start, runtime, None),
        (runtime, fields, '是'),
        (fields, changed, None),
        (changed, redact, '是'),
    ]:
        diagram.edge(source, target, label, src='B', dst='T')

    diagram.edge(runtime, missing, '否', src='R', dst='L')
    diagram.edge(changed, clean, '否', src='R', dst='L')
    diagram.edge(missing, end, src='R', dst='TR', points=[(858, 264)])
    diagram.edge(clean, end, src='R', dst='TL', points=[(752, 536)])
    diagram.edge(redact, end, src='R', dst='L')

    diagram.legend(60, 756, [
        ('peach', '起止节点'),
        ('apricot', '条件判断'),
        ('lav', '入参提取'),
        ('key', '脱敏改写'),
        ('mint', '原参放行'),
    ])
    diagram.footer(60, 788, '读图：自上而下为主路径，向右为原参放行分支，最终汇入宿主继续处理调用。')

    drawio_path = Path(__file__).with_suffix('.drawio')
    png_path = Path(__file__).with_suffix('.png')
    diagram.save(str(drawio_path))
    cli = resolve_drawio_cli()
    if cli:
        diagram.export(str(drawio_path), str(png_path), scale=diagram.scale_for(4000), cli=cli)


if __name__ == '__main__':
    main()
