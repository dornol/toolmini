# cases.json 의 우리 이스케이프 결과를 Python·bash·sqlite·csv·xml 이 읽은 결과 → stdout(JSON)
# 문자열은 UTF-16 코드 단위 16진수로 비교 (서로게이트·NUL 까지)
import ast, csv, html, io, json, shlex, sqlite3, subprocess, sys
import xml.etree.ElementTree as ET

c = json.load(open(sys.argv[1], encoding="utf-8"))

def u16(s):
    b = s.encode("utf-16-be", "surrogatepass")
    return " ".join(b[i:i+2].hex() for i in range(0, len(b), 2))

def safe(f):
    try:
        return u16(f())
    except Exception as e:
        return "ERR " + type(e).__name__ + ": " + str(e)[:80]

db = sqlite3.connect(":memory:")
out = {"escaped": [], "literals": {}}
for s, e in zip(c["strings"], c["escaped"]):
    r = {}
    for k in ("python", "python-ascii"):
        r[k] = safe(lambda: ast.literal_eval(e[k]))
    r["html"] = safe(lambda: html.unescape(e["html"]))
    r["xml-text"] = safe(lambda: ET.fromstring("<a>" + e["xml"] + "</a>").text or "")
    r["xml-attr"] = safe(lambda: ET.fromstring('<a v="' + e["xml"] + '"/>').get("v"))
    r["sql"] = safe(lambda: db.execute("SELECT " + e["sql"]).fetchone()[0])
    r["shell-shlex"] = safe(lambda: (lambda w: w[0] if len(w) == 1 else "x" * 99)(shlex.split(e["shell"], posix=True)) if s else "")
    if "\0" in e["shell"]:
        r["shell-bash"] = "SKIP: 셸 인자에는 NUL 을 담을 수 없다"
    else:
        p = subprocess.run(["bash", "-c", "printf %s " + e["shell"]], capture_output=True)
        r["shell-bash"] = u16(p.stdout.decode("utf-8", "surrogateescape")) if p.returncode == 0 else "ERR " + p.stderr.decode()[:80]
    r["csv"] = safe(lambda: next(csv.reader(io.StringIO(e["csv"] + ",x")))[0])
    out["escaped"].append(r)
for k, xs in c["literals"].items():
    res = []
    for x in xs:
        src = x["src"]
        if k == "python":
            res.append(safe(lambda: ast.literal_eval("'" + src + "'")))
        elif k == "html":
            res.append(safe(lambda: html.unescape(src)))
        elif k == "shell":
            p = subprocess.run(["bash", "-c", "printf %s " + src], capture_output=True)
            res.append(u16(p.stdout.decode()) if p.returncode == 0 else "ERR")
        elif k == "json":
            res.append(safe(lambda: json.loads('"' + src + '"')))
        else:
            res.append(None)
    out["literals"][k] = res
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
print()
