# /g/lines.json 의 문장을 Python 코덱으로 깨뜨린다 → /out/ref-python.json
# cp1252 의 정의되지 않은 5바이트(81·8D·8F·90·9D)는 브라우저(WHATWG)·MySQL latin1 처럼 같은 번호의 C1 제어 문자로 (Python 기본은 오류)
import codecs, json, sys
def c1(e): return (''.join(chr(b) for b in e.object[e.start:e.end]), e.end)
def c1enc(e): return (bytes(ord(c) for c in e.object[e.start:e.end] if ord(c) in (0x81, 0x8d, 0x8f, 0x90, 0x9d)), e.end) if all(ord(c) in (0x81, 0x8d, 0x8f, 0x90, 0x9d) for c in e.object[e.start:e.end]) else (_ for _ in ()).throw(e)
codecs.register_error('c1', c1)
codecs.register_error('c1enc', c1enc)
PY = {'utf-8': 'utf-8', 'cp949': 'cp949', 'cp1252': 'cp1252', 'latin1': 'latin-1'}
STEPS = [('utf-8', 'cp1252'), ('utf-8', 'latin1'), ('utf-8', 'cp949'), ('cp949', 'cp1252'), ('cp949', 'latin1'), ('cp949', 'utf-8')]
def corrupt(s, w, r):
    try: b = s.encode(PY[w], 'c1enc' if w == 'cp1252' else 'strict')
    except Exception: return None
    return b.decode(PY[r], 'c1' if r == 'cp1252' else 'replace')
lines = json.load(open('/g/lines.json'))
out = {'corrupt': [], 'double': []}
for s in lines:
    out['corrupt'].append({f'{w}>{r}': corrupt(s, w, r) for w, r in STEPS})
    once = corrupt(s, 'utf-8', 'cp1252')
    out['double'].append(corrupt(once, 'utf-8', 'cp1252'))
# CP949 로 읽을 수 없는 바이트열 (홀로 남은 첫 바이트, 쓰지 않는 둘째 바이트, 0x80·0xFF)
bad = ['b0', 'b0a1b0', 'c9a1', 'fe41', '80', 'ff', 'a1a1ff41', '81418141c8', 'c8fea1']
out['badCp949'] = {h: bytes.fromhex(h).decode('cp949', 'replace') for h in bad}
json.dump(out, open('/out/ref-python.json', 'w'), indent=1, ensure_ascii=False)
print('Python ' + sys.version.split()[0])
