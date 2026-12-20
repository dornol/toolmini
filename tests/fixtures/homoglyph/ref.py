# Unicode TR39 confusables.txt 로 "한 글자 → ASCII 영문자 한 글자" 로 보이는 문자를 뽑아 /out/ref-confusables.json 에 쓴다
# (skeleton = NFD → 대응표 → NFD, UTS #39 §4). 각 문자의 스크립트·일반 분류도 함께 (unicodedata 는 스크립트가 없어 Scripts.txt 를 씀)
import json, sys, unicodedata, re
conf = {}
version = None
for line in open('/w/confusables.txt', encoding='utf-8-sig'):
    if version is None and line.startswith('# Version:'):
        version = line.split(':', 1)[1].strip()
    line = line.split('#', 1)[0].strip()
    if not line:
        continue
    src, dst, _ = [x.strip() for x in line.split(';')]
    conf[chr(int(src, 16))] = ''.join(chr(int(h, 16)) for h in dst.split())
def skeleton(s):
    s = unicodedata.normalize('NFD', s)
    s = ''.join(conf.get(c, c) for c in s)
    return unicodedata.normalize('NFD', s)
scripts = {}
for line in open('/w/Scripts.txt', encoding='utf-8'):
    line = line.split('#', 1)[0].strip()
    if not line:
        continue
    rng, sc = [x.strip() for x in line.split(';')]
    a, _, b = rng.partition('..')
    for cp in range(int(a, 16), int(b or a, 16) + 1):
        scripts[cp] = sc
out = {}
for c in conf:
    if len(c) != 1:
        continue
    sk = skeleton(c)
    if re.fullmatch('[A-Za-z]', sk) and c != sk and unicodedata.category(c).startswith('L'):
        out['%04X' % ord(c)] = {'ch': c, 'skeleton': sk, 'script': scripts.get(ord(c), 'Unknown'), 'name': unicodedata.name(c, '?')}
# 라틴 소문자·대문자 자체의 skeleton (rn→m 처럼 ASCII 끼리도 바뀌는 것 확인용)
latin = {c: skeleton(c) for c in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'}
json.dump({'version': version, 'map': out, 'latin': latin}, open('/out/ref-confusables.json', 'w'), ensure_ascii=False, indent=0, sort_keys=True)
print('confusables ' + version + ', python ' + sys.version.split()[0])
