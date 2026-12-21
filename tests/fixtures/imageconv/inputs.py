# 변환 시험에 넣을 그림들 (Pillow 로 직접): python3 -I inputs.py <폴더>
import sys, io, struct
from PIL import Image, ImageDraw
d = sys.argv[1]

# 반투명·투명 띠가 있는 RGBA
a = Image.new('RGBA', (64, 48), (0, 0, 0, 0))
for x in range(64):
    for y in range(48):
        a.putpixel((x, y), (x * 4, y * 5, 200, 0 if x < 16 else 128 if x < 32 else 255))
a.save(f'{d}/alpha.png')

# 부드러운 그러데이션 + 도형 (품질에 따른 크기)
p = Image.new('RGB', (240, 160))
for x in range(240):
    for y in range(160):
        p.putpixel((x, y), (x, y + 60, (x + y) // 2))
ImageDraw.Draw(p).ellipse((60, 30, 180, 130), fill=(250, 240, 40))
p.save(f'{d}/photo.jpg', quality=95)

# EXIF Orientation=6 (보여 줄 때 시계 방향 90°): 저장된 80×40 의 왼쪽 위 빨강 → 보이는 40×80 의 오른쪽 위
e = Image.new('RGB', (80, 40), (255, 255, 255))
ImageDraw.Draw(e).rectangle((0, 0, 9, 9), fill=(255, 0, 0))
ex = Image.Exif(); ex[0x0112] = 6
e.save(f'{d}/exif6.jpg', quality=95, exif=ex.tobytes())

# 16비트 회색, CMYK JPEG, 2장짜리 GIF, BMP, ICO
g = Image.new('I;16', (32, 32))
for x in range(32):
    for y in range(32):
        g.putpixel((x, y), x * 2048)
g.save(f'{d}/gray16.png')
Image.new('CMYK', (32, 32), (0, 255, 255, 0)).save(f'{d}/cmyk.jpg', quality=95)  # 빨강
f1 = Image.new('RGB', (32, 32), (0, 0, 255)); f2 = Image.new('RGB', (32, 32), (0, 255, 0))
f1.save(f'{d}/anim.gif', save_all=True, append_images=[f2], duration=100, loop=0)
Image.new('RGB', (30, 20), (10, 200, 30)).save(f'{d}/plain.bmp')
Image.new('RGBA', (32, 32), (200, 30, 30, 255)).save(f'{d}/icon.ico', sizes=[(32, 32)])

# 1px 줄무늬 400×400: 10% 로 줄이면 고르게 회색이어야 한다 (계단·물결이 생기면 표준편차가 큼)
s = Image.new('L', (400, 400))
for x in range(400):
    for y in range(400):
        s.putpixel((x, y), 255 if x % 2 == 0 else 0)
s.save(f'{d}/stripes.png')

# SVG: 크기 없이 viewBox 만 (200×100, 왼쪽 빨강·오른쪽 파랑), 크기 있음
open(f'{d}/viewbox.svg', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="100" height="100" fill="#f00"/><rect x="100" width="100" height="100" fill="#00f"/></svg>')
open(f'{d}/sized.svg', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60" viewBox="0 0 200 100"><rect width="100" height="100" fill="#f00"/><rect x="100" width="100" height="100" fill="#00f"/></svg>')
# 정사각형 viewBox, 크기 없음: 브라우저 기본 300×150 상자에 맞춰 찌그러지면 안 된다
open(f'{d}/square.svg', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="50" fill="#0a0"/></svg>')
