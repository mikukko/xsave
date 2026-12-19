#!/usr/bin/env python3
"""生成全系现代 iPhone 的浅色 / 深色 PWA 原生启动图（apple-touch-startup-image）与 favicon.ico。"""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "static" / "icons"
SPLASH_DIR = ICONS_DIR / "splash"
ICON_SRC = ICONS_DIR / "icon-512.png"

# (device_width, device_height, dpr, label)
IPHONE_SPECS: list[tuple[int, int, int, str]] = [
    (440, 956, 3, "iPhone 16 Pro Max / 17 Pro Max"),
    (420, 912, 3, "iPhone 17 Air"),
    (402, 874, 3, "iPhone 16 Pro / 17 / 17 Pro"),
    (430, 932, 3, "iPhone 14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus"),
    (393, 852, 3, "iPhone 14 Pro / 15 / 15 Pro / 16"),
    (428, 926, 3, "iPhone 12 Pro Max / 13 Pro Max / 14 Plus"),
    (390, 844, 3, "iPhone 12 / 12 Pro / 13 / 13 Pro / 14 / 16e"),
    (375, 812, 3, "iPhone X / XS / 11 Pro / 12 mini / 13 mini"),
    (414, 896, 3, "iPhone XS Max / 11 Pro Max"),
    (414, 896, 2, "iPhone XR / 11"),
    (375, 667, 2, "iPhone SE / 8"),
]

THEMES: list[tuple[str, str]] = [
    ("light", "0xedf2fb"),
    ("dark", "0x080c14"),
]


def main() -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("未找到 ffmpeg，无法生成启动图")
    if not ICON_SRC.exists():
        raise FileNotFoundError(f"缺少源图标：{ICON_SRC}")

    SPLASH_DIR.mkdir(parents=True, exist_ok=True)

    # 先从 icon-512.png 裁出带 1px 抗锯齿真透明圆角的临时源图（吃掉原图四角白底）
    icon_alpha = SPLASH_DIR / "_icon_alpha_tmp.png"
    # 512x512 图标，原 SVG rx=116；略微内缩 2px 彻底去除白底边缘杂色
    cx = "256"
    cy = "256"
    half = "254"
    r = "114"
    # SDF 到圆角矩形边缘的距离：<=0 在内部(不透明)，>=1.5 在外部(全透明)
    dx = f"max(abs(X-{cx})-({half}-{r}),0)"
    dy = f"max(abs(Y-{cy})-({half}-{r}),0)"
    dist = f"hypot({dx},{dy})-{r}"
    alpha_expr = f"clip((1.5-({dist}))/1.5,0,1)*255"
    subprocess.run(
        [
            ffmpeg,
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(ICON_SRC),
            "-vf",
            f"format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='{alpha_expr}'",
            "-frames:v",
            "1",
            str(icon_alpha),
        ],
        check=True,
    )

    total_bytes = 0
    try:
        for dw, dh, dpr, _label in IPHONE_SPECS:
            pw = dw * dpr
            ph = dh * dpr
            icon_px = 88 * dpr  # 88pt 居中图标，与 iOS 原生启动屏比例一致
            for theme_name, bg_hex in THEMES:
                out = SPLASH_DIR / f"iphone-{pw}x{ph}-{theme_name}.png"
                filter_complex = (
                    f"color=c={bg_hex}:s={pw}x{ph}[bg];"
                    f"[0:v]scale={icon_px}:{icon_px}:flags=lanczos[ic];"
                    f"[bg][ic]overlay=(W-w)/2:(H-h)/2:format=auto,"
                    f"format=rgb24"
                )
                cmd = [
                    ffmpeg,
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    str(icon_alpha),
                    "-filter_complex",
                    filter_complex,
                    "-frames:v",
                    "1",
                    "-compression_level",
                    "9",
                    str(out),
                ]
                subprocess.run(cmd, check=True)
                size = out.stat().st_size
                total_bytes += size
                print(f"OK {out.name:<34} {pw}x{ph}  {size / 1024:.1f} KB")

        # 顺手生成 32x32 透明圆角 favicon.ico 消除根路径 404
        favicon = ICONS_DIR / "favicon.ico"
        subprocess.run(
            [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-i",
                str(icon_alpha),
                "-vf",
                "scale=32:32:flags=lanczos",
                "-frames:v",
                "1",
                str(favicon),
            ],
            check=True,
        )
        print(f"OK {favicon.name:<34} 32x32  {favicon.stat().st_size / 1024:.1f} KB")
        print(f"Total splash size: {total_bytes / 1024:.1f} KB ({len(IPHONE_SPECS) * len(THEMES)} files)")
    finally:
        if icon_alpha.exists():
            icon_alpha.unlink()


if __name__ == "__main__":
    main()
