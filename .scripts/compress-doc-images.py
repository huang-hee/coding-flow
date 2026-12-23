#!/usr/bin/env python3
"""把文档里的 PNG 图片压缩到大小上限以内，默认 500KB。

用法：
  python3 .scripts/compress-doc-images.py <图片或目录>... [--method octree|liq] [--limit-kb 500] [--long-side 4000] [--dry-run]

做法：长边超过 --long-side 的先缩到这个长度，再减色成调色板图，从 256 色起逐档往下试，取第一个不超过上限的。
- 不超过上限的图片不动。
- 最少减到 128 色：再少文字的颜色会发灰。减到 128 色仍超过上限的保持原样，脚本以非零退出。
- 减色方式用 --method 选：
  - octree（默认）：各个色相都保留，过渡色归并得粗。适合色块加文字的结构图；用在渐变上会出色带。
  - liq：按画面里颜色的分布分配调色板，渐变过渡平滑。适合渐变、插画；用在结构图上小面积的彩色文字会发灰。
- 减色后把大面积的纯色（背景、色块）在调色板里改回原值，背景仍是原来的颜色。
- draw.io 导出时内嵌的图源（关键字为 mxGraphModel、mxfile 的文本数据块）和 XMP 元数据原样保留，压缩后的图仍能在 draw.io 里打开编辑。
- 照片、截图这类颜色很多的图片减色后可能有色带，压完要放大核对。

依赖 Pillow；--method liq 需要 Pillow 带 libimagequant。
"""
from __future__ import annotations

import argparse
import io
import struct
import sys
from pathlib import Path

from PIL import Image, features

PNG_SIGNATURE = b'\x89PNG\r\n\x1a\n'
# 逐档尝试的颜色数，从多到少
COLOR_STEPS = (256, 192, 160, 128)
# 原样保留的文本数据块：draw.io 内嵌的图源、XMP 元数据
TEXT_CHUNK_TYPES = (b'tEXt', b'zTXt', b'iTXt')
KEEP_KEYWORDS = (b'mxGraphModel', b'mxfile', b'XML:com.adobe.xmp')
METHODS = {'octree': Image.Quantize.FASTOCTREE, 'liq': Image.Quantize.LIBIMAGEQUANT}
# 占画面不低于这个比例的颜色算大面积的纯色，减色后改回原值；调色板里的值和原值每个通道差不超过 MAIN_COLOR_DRIFT 才算同一个颜色
MAIN_COLOR_SHARE = 0.005
MAIN_COLOR_DRIFT = 4


def read_chunks(data: bytes) -> list[tuple[bytes, bytes]]:
    """把 PNG 拆成数据块，每项是类型和包含长度、类型、内容、校验的整块字节。"""
    chunks, pos = [], len(PNG_SIGNATURE)
    while pos < len(data):
        (length,) = struct.unpack('>I', data[pos:pos + 4])
        end = pos + 12 + length
        chunks.append((data[pos + 4:pos + 8], data[pos:end]))
        pos = end
    return chunks


def kept_chunks(data: bytes) -> list[bytes]:
    """取出要原样保留的文本数据块，整块返回。"""
    res = []
    for kind, raw in read_chunks(data):
        if kind in TEXT_CHUNK_TYPES and raw[8:-4].split(b'\x00', 1)[0] in KEEP_KEYWORDS:
            res.append(raw)
    return res


def insert_after_header(data: bytes, extra: list[bytes]) -> bytes:
    """把数据块插到 IHDR 后面。"""
    if not extra:
        return data
    header_end = len(PNG_SIGNATURE) + 12 + struct.unpack('>I', data[8:12])[0]
    return data[:header_end] + b''.join(extra) + data[header_end:]


def has_transparency(image: Image.Image) -> bool:
    """图片里有没有不是完全不透明的像素。"""
    if image.mode in ('RGBA', 'LA'):
        lowest = image.getchannel('A').getextrema()[0]
        return isinstance(lowest, (int, float)) and lowest < 255
    return image.mode == 'P' and 'transparency' in image.info


def restore_main_colors(image: Image.Image, reduced: Image.Image) -> None:
    """减色会让大面积的纯色偏一两个色阶，背景不再是纯白；把这些颜色在调色板里改回原值，像素数据不变。"""
    if image.mode != 'RGB':
        return
    floor = image.width * image.height * MAIN_COLOR_SHARE
    main = sorted((item for item in image.getcolors(maxcolors=1 << 24) or [] if item[0] >= floor), reverse=True)
    colors = [color for _, color in main if isinstance(color, tuple)]
    if not colors:
        return
    strip = Image.new('RGB', (len(colors), 1))
    strip.putdata(colors)
    # 调色板图每个像素一个字节，就是它用的调色板项
    indexes = list(strip.quantize(palette=reduced, dither=Image.Dither.NONE).tobytes())
    palette = reduced.getpalette() or []
    taken: set[int] = set()
    for color, index in zip(colors, indexes):
        current = palette[index * 3:index * 3 + 3]
        # 一个调色板项只改一次，留给占比最大的那个颜色；和原值差得远的不是同一个颜色，不改
        if index in taken or len(current) < 3 or max(abs(a - b) for a, b in zip(color, current)) > MAIN_COLOR_DRIFT:
            continue
        palette[index * 3:index * 3 + 3] = color[:3]
        taken.add(index)
    reduced.putpalette(palette)


def compress(path: Path, limit: int, long_side: int, method: str) -> tuple[bytes, tuple[int, int], int] | None:
    """压缩一张图片，返回压缩后的字节、尺寸和颜色数；压不到上限以内时返回 None。"""
    original = path.read_bytes()
    extra = kept_chunks(original)
    image = Image.open(io.BytesIO(original))
    image = image.convert('RGBA') if has_transparency(image) else image.convert('RGB')
    width, height = image.size
    if max(width, height) > long_side:
        ratio = long_side / max(width, height)
        image = image.resize((round(width * ratio), round(height * ratio)), Image.Resampling.LANCZOS)
    for colors in COLOR_STEPS:
        reduced = image.quantize(colors=colors, method=METHODS[method])
        restore_main_colors(image, reduced)
        buffer = io.BytesIO()
        # 重新保存不带原图的文本数据块，要保留的由 insert_after_header 放回去
        reduced.save(buffer, format='PNG', optimize=True)
        result = insert_after_header(buffer.getvalue(), extra)
        if len(result) <= limit:
            return result, image.size, colors
    return None


def collect(targets: list[str]) -> list[Path]:
    """把参数里的文件和目录展开成 PNG 文件列表。"""
    files: list[Path] = []
    for target in targets:
        path = Path(target)
        if path.is_dir():
            files.extend(sorted(path.rglob('*.png')))
        elif path.suffix.lower() == '.png':
            files.append(path)
        else:
            print(f'跳过，不是 PNG：{path}')
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description='把文档里的 PNG 图片压缩到大小上限以内')
    parser.add_argument('targets', nargs='+', help='图片或目录，目录会递归找 PNG')
    parser.add_argument('--method', choices=sorted(METHODS), default='octree', help='减色方式：octree 适合结构图，liq 适合渐变、插画')
    parser.add_argument('--limit-kb', type=int, default=500, help='大小上限，单位 KB，按 1000 字节算')
    parser.add_argument('--long-side', type=int, default=4000, help='长边超过这个像素数的先缩到这个长度')
    parser.add_argument('--dry-run', action='store_true', help='只报告会怎么压，不写文件')
    args = parser.parse_args()

    if args.method == 'liq' and not features.check_feature('libimagequant'):
        print('--method liq 需要 Pillow 带 libimagequant，当前安装的没有')
        return 2

    limit = args.limit_kb * 1000
    failed = 0
    for path in collect(args.targets):
        before = path.stat().st_size
        if before <= limit:
            print(f'不用压  {before / 1000:7.0f}KB  {path}')
            continue
        result = compress(path, limit, args.long_side, args.method)
        if result is None:
            failed += 1
            print(f'压不下  {before / 1000:7.0f}KB  {path}：减到 {COLOR_STEPS[-1]} 色仍超过 {args.limit_kb}KB，保持原样')
            continue
        data, (width, height), colors = result
        if not args.dry_run:
            temp = path.with_suffix('.png.tmp')
            temp.write_bytes(data)
            temp.replace(path)
        print(f'已压缩  {before / 1000:7.0f}KB → {len(data) / 1000:4.0f}KB  {width}x{height}  {colors} 色  {path}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
