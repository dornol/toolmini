# 무작위 메시지(유효·깨진 것 섞어서)를 만들고 protoc --decode_raw 결과를 기록
import random, subprocess, json, sys
random.seed(7)
def varint(n):
    out = b''
    n &= (1 << 64) - 1
    while True:
        b = n & 0x7f; n >>= 7
        out += bytes([b | (0x80 if n else 0)])
        if not n: return out
def msg(depth=0):
    out = b''
    for _ in range(random.randint(0, 6)):
        no = random.choice([1, 2, 3, 5, 15, 16, 100, 2047, 536870911])
        w = random.choice([0, 0, 1, 2, 2, 2, 5] + ([3] if depth < 3 else []))
        out += varint(no << 3 | w)
        if w == 0: out += varint(random.choice([0, 1, 127, 128, 300, 2**31, 2**63, 2**64 - 1, random.getrandbits(40)]))
        elif w == 1: out += random.randbytes(8)
        elif w == 5: out += random.randbytes(4)
        elif w == 2:
            kind = random.random()
            body = msg(depth + 1) if kind < 0.4 and depth < 4 else random.choice([b'', b'hello', '한글'.encode(), random.randbytes(random.randint(1, 12)), b'"\'\\\n\t\x7f'])
            out += varint(len(body)) + body
        elif w == 3:
            out += msg(depth + 1) + varint(no << 3 | 4)
    return out
cases = []
for i in range(400):
    b = msg()
    if i % 5 == 4 and b:  # 깨뜨리기
        b = b[:random.randint(0, len(b) - 1)] + (random.randbytes(1) if random.random() < 0.5 else b'')
    r = subprocess.run([sys.executable, '-m', 'grpc_tools.protoc', '--decode_raw'], input=b, capture_output=True)
    out = r.stdout.decode('latin-1') if r.returncode == 0 else 'FAIL'
    cases.append({'hex': b.hex(), 'raw': out})
json.dump(cases, open('/fuzz.json', 'w'))
print(len(cases), sum(1 for c in cases if c['raw'] == 'FAIL'))
