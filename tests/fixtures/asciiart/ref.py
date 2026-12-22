# Pillow 로: RGBA 를 흰 배경에 합성 → convert('L') → resize((W, H), Image.BOX) 칸 밝기, 그 밝기로 글자 단계·점자(U+2800)를 따로 셈
import json, sys, os
from PIL import Image
RAMPS = {"standard": "@%#*+=-:. ", "blocks": "█▓▒░ ", "detailed": "$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'. "}
DOTS = [[0, 3], [1, 4], [2, 5], [6, 7]]  # 점 번호-1: (줄, 왼/오른)
imgs, cases = sys.argv[1], json.load(open(sys.argv[2]))
out = []
for c in cases:
    f = next(x for x in os.listdir(imgs) if x.startswith(c["img"] + "_"))
    w, h = map(int, f[len(c["img"]) + 1:-5].split("x"))
    im = Image.frombytes("RGBA", (w, h), open(os.path.join(imgs, f), "rb").read())
    bg = Image.new("RGBA", (w, h), (255, 255, 255, 255))
    g = Image.alpha_composite(bg, im).convert("L").resize((c["W"], c["H"]), Image.BOX)
    v = list(g.getdata())
    o, W = c["o"], c["W"]
    lines = []
    for r in range(c["rows"]):
        line = ""
        for col in range(c["cols"]):
            if o["ramp"] == "braille":
                bits = 0
                for dy in range(4):
                    for dx in range(2):
                        x = v[(r * 4 + dy) * W + col * 2 + dx]
                        if (x >= o["threshold"]) if o["invert"] else (x < o["threshold"]):
                            bits |= 1 << DOTS[dy][dx]
                line += chr(0x2800 + bits)
            else:
                ramp = RAMPS[o["ramp"]]
                i = min(len(ramp) - 1, x * len(ramp) // 256) if (x := v[r * W + col]) is not None else 0
                line += ramp[len(ramp) - 1 - i if o["invert"] else i]
        lines.append(line if o["ramp"] == "braille" else line.rstrip())
    out.append({"img": c["img"], "cells": v, "text": "\n".join(lines)})
json.dump(out, sys.stdout, ensure_ascii=False)
print()
