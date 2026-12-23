# gen.mjs 가 만든 파일을 Pillow·ImageMagick·exiftool·rsvg-convert 로 읽어 → ref.json
# 사용: python ref.py <gen 출력 폴더>  (make.sh 가 Docker 안에서)
import hashlib, json, math, os, subprocess, sys
from PIL import Image, ImageOps

D = sys.argv[1]
cases = json.load(open(os.path.join(D, "cases.json")))
raw = lambda name: open(os.path.join(D, "raw", name + ".raw"), "rb").read()


def compare(a: bytes, b: bytes):
    """같으면 'same', 길이가 다르면 'size', 아니면 PSNR(dB)·평균 오차·가장 큰 차이"""
    if a == b:
        return "same"
    if len(a) != len(b):
        return {"size": [len(a), len(b)]}
    se = sum((x - y) ** 2 for x, y in zip(a, b))
    mae = sum(abs(x - y) for x, y in zip(a, b)) / len(a)
    return {"psnr": round(10 * math.log10(255 * 255 / (se / len(a))), 2), "mae": round(mae, 2), "max": max(abs(x - y) for x, y in zip(a, b))}


def magick(f):
    r = subprocess.run(["identify", "-format", "%m|%w|%h|%[colorspace]|%[interlace]|%z\\n", f], capture_output=True, text=True)
    lines = [l for l in r.stdout.splitlines() if l]
    if r.returncode or not lines:
        return {"error": (r.stderr.strip().splitlines() or ["?"])[0][:160]}
    m, w, h, cs, il, depth = lines[0].split("|")
    return {"format": m, "w": int(w), "h": int(h), "colorspace": cs, "interlace": il, "depth": int(depth), "frames": len(lines)}


def exiftool(f):
    r = subprocess.run(["exiftool", "-j", "-n", "-Orientation", "-FileType", "-ImageWidth", "-ImageHeight", f], capture_output=True, text=True)
    try:
        j = json.loads(r.stdout)[0]
    except Exception:
        return {"error": r.stderr.strip()[:160]}
    return {k: j.get(k) for k in ["FileType", "ImageWidth", "ImageHeight", "Orientation"]}


out = {}
for c in cases:
    f = os.path.join(D, "files", c["file"])
    rec = {"magick": magick(f), "exiftool": exiftool(f)}
    e = c["expect"]
    if e.get("svg"):
        png = f + ".rsvg.png"
        r = subprocess.run(["rsvg-convert", f, "-o", png], capture_output=True, text=True)
        rec["rsvg"] = {"error": r.stderr.strip()[:160]} if r.returncode else {"w": Image.open(png).size[0], "h": Image.open(png).size[1]}
        x = subprocess.run(["xmllint", "--noout", f], capture_output=True, text=True)
        rec["xmllint"] = x.returncode == 0
        if e.get("same") and not r.returncode:
            rec["pixels"] = compare(Image.open(png).convert("RGB").tobytes(), raw(c["id"]))
        out[c["id"]] = rec
        continue
    try:
        im = Image.open(f)
        rec["format"], rec["mode"], rec["size"] = im.format, im.mode, list(im.size)
        rec["frames"] = getattr(im, "n_frames", 1)
        if im.format == "ICO":
            rec["sizes"] = sorted([list(s) for s in im.info["sizes"]])
            rec["pixels"] = {}
            for s in rec["sizes"]:
                ic = Image.open(f)
                ic.size = tuple(s)
                ic.load()
                rec["pixels"][str(s[0])] = compare(ic.convert("RGBA").tobytes(), raw(f"{c['id']}.{s[0]}"))
        else:
            im.load()
            rec["orientation"] = im.getexif().get(0x0112)
            if "" in c["raw"]:
                got = im.convert("RGBA") if im.mode == "P" else im
                rec["pixels"] = compare(got.tobytes(), raw(c["id"]))
            if "upright" in c["raw"]:
                rec["upright"] = compare(ImageOps.exif_transpose(im).convert("RGB").tobytes(), raw(c["id"] + ".upright"))
    except Exception as ex:
        rec["error"] = f"{type(ex).__name__}: {str(ex)[:120]}"
    out[c["id"]] = rec

json.dump(out, sys.stdout, ensure_ascii=False, indent=1, sort_keys=True)
print()
