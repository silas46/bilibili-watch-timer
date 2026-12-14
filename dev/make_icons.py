"""生成扩展图标（粉色圆角方块 + 白色播放三角）。"""

import os

from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
os.makedirs(OUT, exist_ok=True)

TOP = (255, 157, 184)
BOTTOM = (251, 114, 153)
SS = 8  # 超采样倍数


def make(size: int) -> Image.Image:
    S = size * SS
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # 渐变底
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / (S - 1)
        color = tuple(int(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,)
        gd.line([(0, y), (S, y)], fill=color)

    # 圆角遮罩
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, S - 1, S - 1], radius=int(S * 0.235), fill=255
    )
    canvas.paste(grad, (0, 0), mask)

    # 播放三角（按重心做视觉居中）
    d = ImageDraw.Draw(canvas)
    cx, cy = S * 0.5, S * 0.5
    w, h = S * 0.30, S * 0.34
    x0 = cx - w * 0.34
    d.polygon(
        [(x0, cy - h / 2), (x0 + w, cy), (x0, cy + h / 2)],
        fill=(255, 255, 255, 255),
    )

    # 顶部柔和高光（跟随圆角裁剪，避免出现硬边）
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd2 = ImageDraw.Draw(gloss)
    for y in range(S):
        a = int(30 * max(0.0, 1 - y / (S * 0.62)))
        if a > 0:
            gd2.line([(0, y), (S, y)], fill=(255, 255, 255, a))
    canvas = Image.alpha_composite(
        canvas,
        Image.composite(gloss, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask),
    )

    return canvas.resize((size, size), Image.LANCZOS)


for size in (16, 32, 48, 128):
    path = os.path.join(OUT, f"icon{size}.png")
    make(size).save(path, "PNG")
    print("wrote", path)
