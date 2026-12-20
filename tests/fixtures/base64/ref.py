# cases.json 의 Base64 입력을 Python base64 (validate=True, 공백을 빼고 = 를 채운 뒤 표준·URL-safe) 로 읽는다 → /out/ref-python.json
import base64, binascii, json, re, sys
cases = json.load(open('/fx/cases.json'))['decode']
def dec(s, url):
    bare = re.sub(r'\s+', '', s)
    while len(bare) % 4 not in (0, 1): bare += '='
    try:
        b = base64.b64decode(bare.translate(str.maketrans('-_', '+/')) if url else bare, validate=True)
        if url and re.search(r'[+/]', bare): return None
        return b.hex()
    except (binascii.Error, ValueError): return None
out = {s: {'std': dec(s, False), 'url': dec(s, True)} for s in cases}
json.dump(out, open('/out/ref-python.json', 'w'), indent=1, ensure_ascii=False)
print('Python ' + sys.version.split()[0])
