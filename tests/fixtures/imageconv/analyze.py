# 브라우저가 만든 파일을 Pillow 로 열어 본다 → results.json
# python3 -I analyze.py <입력 폴더> <출력 폴더>
import json, os, sys, statistics
from PIL import Image, ImageChops
pillow_avif = True
try:
    import pillow_avif  # noqa (Pillow 11.3+ 는 AVIF 를 스스로 읽는다)
except Exception:
    pass
ind, out = sys.argv[1], sys.argv[2]
meta = json.load(open(f'{out}/meta.json', encoding='utf-8'))
cases = {c['id']: c for c in json.load(open(os.path.join(os.path.dirname(__file__), 'cases.json'), encoding='utf-8'))}

def mean_rgb(im, box=None):
    im = im.convert('RGB')
    if box: im = im.crop(box)
    px = list(im.get_flattened_data())
    return [round(sum(p[i] for p in px) / len(px)) for i in range(3)]

def near(a, b, tol): return all(abs(x - y) <= tol for x, y in zip(a, b))

def psnr(a, b):
    a = a.convert('RGB'); b = b.convert('RGB').resize(a.size)
    d = list(ImageChops.difference(a, b).get_flattened_data())
    mse = sum(x * x for p in d for x in p) / (len(d) * 3)
    import math
    return 99 if mse == 0 else round(10 * math.log10(255 * 255 / mse))

src = {n: Image.open(f'{ind}/{n}') for n in ['alpha.png', 'photo.jpg']}
res = {}
for b, m in meta.items():
    r = res[b] = {'supported': m['supported'], 'cases': {}}
    for cid, info in m['cases'].items():
        c = cases[cid]
        o = {'error': info['error']} if 'error' in info else {}
        if not o:
            path = f"{out}/files/{b}/" + [f for f in os.listdir(f'{out}/files/{b}') if f.startswith(cid + '.')][0]
            im = Image.open(path); im.load()
            o = {'format': im.format, 'size': list(im.size), 'reported': [info['w'], info['h']], 'natural': info['natural'], 'bitmap': info['bitmap'], 'asked': c['format'], 'bytes': os.path.getsize(path)}
            o['wrongType'] = info['type'] != c['format']
            if cid == 'alpha-png':
                a = src['alpha.png']
                # 반투명 픽셀은 캔버스가 미리 곱한 알파로 저장해 RGB 가 조금 바뀔 수 있다: 불투명·투명 띠만 정확히
                o['opaqueExact'] = list(im.crop((32, 0, 64, 48)).get_flattened_data()) == list(a.crop((32, 0, 64, 48)).get_flattened_data())
                o['alpha'] = sorted(set(p[3] for p in im.get_flattened_data()))
            if cid.startswith('alpha-jpg'):
                bg = (255, 255, 255) if cid.endswith('white') else (255, 0, 0)
                o['transparentIsBg'] = near(mean_rgb(im, (2, 2, 14, 46)), bg, 6)
                o['opaqueKept'] = near(mean_rgb(im, (40, 10, 60, 40)), mean_rgb(src['alpha.png'], (40, 10, 60, 40)), 6)
            if cid in ('alpha-webp', 'alpha-avif'):
                al = im.convert('RGBA').getchannel('A')
                o['alphaBands'] = [round(statistics.mean(al.crop(bx).get_flattened_data())) for bx in ((0, 0, 16, 48), (16, 0, 32, 48), (32, 0, 64, 48))]
            if cid.startswith('photo-') and c['format'] != 'image/png':
                o['psnr'] = psnr(im, src['photo.jpg'])
            if cid.startswith('exif6'):
                w, h = im.size
                o['redCorner'] = [name for name, box in {'topLeft': (0, 0, w // 8, w // 8), 'topRight': (w - w // 8, 0, w, w // 8), 'bottomLeft': (0, h - w // 8, w // 8, h), 'bottomRight': (w - w // 8, h - w // 8, w, h)}.items() if near(mean_rgb(im, box), (255, 0, 0), 60)]
            if cid in ('gray16-png', 'cmyk-png', 'gif-png', 'bmp-png', 'ico-png'):
                o['mean'] = mean_rgb(im)
            if cid == 'stripes-10':
                g = list(im.convert('L').get_flattened_data())
                o['meanGray'] = round(statistics.mean(g)); o['stdev'] = round(statistics.pstdev(g), 1)
            if cid.startswith('square'):
                w, h = im.size
                # 원이 찌그러지지 않았는지: 초록 픽셀이 차지한 가로·세로 폭
                px = im.convert('RGBA').load()
                xs = [x for x in range(w) for y in range(h) if px[x, y][1] > 100 and px[x, y][3] > 100]
                ys = [y for x in range(w) for y in range(h) if px[x, y][1] > 100 and px[x, y][3] > 100]
                o['circle'] = [max(xs) - min(xs) + 1, max(ys) - min(ys) + 1] if xs else None
            if cid.startswith(('viewbox', 'sized')):
                w, h = im.size
                o['left'] = mean_rgb(im, (0, 0, max(1, w // 4), h)); o['right'] = mean_rgb(im, (w - max(1, w // 4), 0, w, h))
        r['cases'][cid] = o
    r['version'] = m['version']
json.dump(res, open(f'{out}/results.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
