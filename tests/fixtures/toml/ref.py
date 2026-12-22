# cases.json → ref.json: 우리가 쓴 TOML 을 tomllib 가 읽은 값, 읽기 문서를 tomllib 가 읽은 값(toml-test 꼴), 망가진 문서의 tomllib 오류 줄
import datetime, json, math, re, sys, tomllib

c = json.load(open(sys.argv[1], encoding="utf-8"))

def plain(v):
    if isinstance(v, dict): return {k: plain(x) for k, x in v.items()}
    if isinstance(v, list): return [plain(x) for x in v]
    if isinstance(v, float) and (math.isinf(v) or math.isnan(v)): return str(v)
    return v

def tag(v, raw=None):
    if isinstance(v, dict): return {k: tag(x) for k, x in v.items()}
    if isinstance(v, list): return [tag(x) for x in v]
    if isinstance(v, bool): return {"type": "bool", "value": "true" if v else "false"}
    if isinstance(v, int): return {"type": "integer", "value": str(v)}
    if isinstance(v, float): return {"type": "float", "value": "nan" if math.isnan(v) else ("inf" if v > 0 else "-inf") if math.isinf(v) else repr(v)}
    if isinstance(v, str): return {"type": "string", "value": v}
    if isinstance(v, datetime.datetime): return {"type": "datetime" if v.tzinfo else "datetime-local", "value": v.isoformat()}
    if isinstance(v, datetime.date): return {"type": "date-local", "value": v.isoformat()}
    if isinstance(v, datetime.time): return {"type": "time-local", "value": v.isoformat()}
    raise TypeError(type(v))

out = {"written": {}, "read": {}, "bad": {}}
for k, w in c["written"].items():
    out["written"][k] = plain(tomllib.loads(w["text"]))
for k, r in c["read"].items():
    out["read"][k] = tag(tomllib.loads(r["text"]))
for k, b in c["bad"].items():
    try:
        tomllib.loads(b["text"])
        out["bad"][k] = {"line": None}
    except tomllib.TOMLDecodeError as e:
        m = re.search(r"line (\d+)", str(e))
        out["bad"][k] = {"line": int(m.group(1)) if m else None, "message": str(e)}
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
print()
