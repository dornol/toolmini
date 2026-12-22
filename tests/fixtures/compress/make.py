# gzip·zlib·raw deflate 시험 파일을 Python(zlib)·GNU gzip 으로 만들고, 우리가 만든 압축(cases.json)을 Python 이 푼 결과를 적는다
# 사용(컨테이너 안): python make.py /fx /out
import base64, gzip, hashlib, io, json, os, random, subprocess, sys, zlib

fx, out = sys.argv[1], sys.argv[2]
os.makedirs(out + "/files", exist_ok=True)
rnd = random.Random(20261223)
text = ("주문번호,상품,수량,메모\n" + "".join(f"A-{i:05d},상품{i % 37},{i % 9 + 1},{'빠른 배송' if i % 3 else 'gift <선물> & 포장'}\n" for i in range(1500))).encode("utf-8")
binary = bytes(rnd.getrandbits(8) for _ in range(20000))
small = "안녕 gzip 😀\n".encode("utf-8")
meta = {}

def put(name, data, orig, note, err=None):
    open(f"{out}/files/{name}", "wb").write(data)
    meta[name] = {"sha256": hashlib.sha256(orig).hexdigest() if orig is not None else None, "length": len(orig) if orig is not None else None, "note": note, "error": err}

def py_err(f):
    try:
        f()
        return None
    except Exception as e:
        return type(e).__name__

for lv in (0, 1, 6, 9):
    put(f"py-gzip-{lv}.gz", gzip.compress(text, compresslevel=lv, mtime=1767225600), text, f"Python gzip level {lv}")
    put(f"py-zlib-{lv}.z", zlib.compress(text, lv), text, f"Python zlib level {lv}")
co = zlib.compressobj(9, zlib.DEFLATED, -15)
put("py-raw.deflate", co.compress(text) + co.flush(), text, "raw deflate (wbits=-15)")
put("py-gzip-binary.gz", gzip.compress(binary, mtime=0), binary, "무작위 바이트 20000개")
put("py-zlib-small.z", zlib.compress(small), small, "짧은 글")
buf = io.BytesIO()
with gzip.GzipFile(filename="orders.csv", mode="wb", fileobj=buf, mtime=1767225600) as g:
    g.write(text)
put("py-gzip-name.gz", buf.getvalue(), text, "파일 이름이 든 gzip")
put("py-empty.gz", gzip.compress(b"", mtime=0), b"", "빈 데이터")
# GNU gzip: 이름·시각 보관(-N 기본), -n, 여러 멤버
open("/tmp/orders.csv", "wb").write(text)
os.utime("/tmp/orders.csv", (1767225600, 1767225600))
subprocess.run(["gzip", "-k", "-9", "-f", "/tmp/orders.csv"], check=True)
put("gnu-gzip-9.gz", open("/tmp/orders.csv.gz", "rb").read(), text, "GNU gzip -9 (이름·시각 보관)")
gn = subprocess.run(["gzip", "-1", "-n", "-c"], input=small, capture_output=True, check=True).stdout
put("gnu-gzip-1n.gz", gn, small, "GNU gzip -1 -n")
a = gzip.compress(text[:1000], mtime=0)
b = gzip.compress(text[1000:], mtime=0)
put("multi.gz", a + b, text, "멤버 2개 (cat a.gz b.gz)")
put("padded.gz", gzip.compress(small, mtime=0) + b"\0" * 512, small, "끝에 0 바이트 512개")
put("trailing.gz", gzip.compress(small, mtime=0) + b"JUNK", small, "끝에 다른 바이트")
good = gzip.compress(text, mtime=0)
put("truncated.gz", good[: len(good) // 2], None, "반쯤 잘린 파일", py_err(lambda: gzip.decompress(good[: len(good) // 2])))
bad = bytearray(good)
bad[len(bad) // 2] ^= 0xFF
put("corrupt.gz", bytes(bad), None, "가운데 바이트를 바꾼 파일", py_err(lambda: gzip.decompress(bytes(bad))))
crcbad = bytearray(good)
crcbad[-6] ^= 1
put("badcrc.gz", bytes(crcbad), None, "CRC32 를 바꾼 파일", py_err(lambda: gzip.decompress(bytes(crcbad))))
zbad = bytearray(zlib.compress(text))
zbad[-1] ^= 1
put("badadler.z", bytes(zbad), None, "Adler-32 를 바꾼 파일", py_err(lambda: zlib.decompress(bytes(zbad))))
json.dump(meta, open(f"{out}/files.json", "w"), ensure_ascii=False, indent=1)

# 우리가 만든 압축을 Python 이 풀기
c = json.load(open(f"{fx}/cases.json", encoding="utf-8"))
res = {}
for k, v in c["ours"].items():
    data = base64.b64decode(v["b64"])
    try:
        f = v["format"]
        raw = gzip.decompress(data) if f == "gzip" else zlib.decompress(data) if f == "zlib" else zlib.decompress(data, -15)
        res[k] = {"sha256": hashlib.sha256(raw).hexdigest(), "length": len(raw)}
    except Exception as e:
        res[k] = {"error": str(e)}
json.dump(res, open(f"{out}/ref.json", "w"), ensure_ascii=False, indent=1)
print("Python", sys.version.split()[0], "zlib", zlib.ZLIB_RUNTIME_VERSION, "|", subprocess.run(["gzip", "--version"], capture_output=True, text=True).stdout.splitlines()[0], file=open(f"{out}/versions.txt", "w"))
