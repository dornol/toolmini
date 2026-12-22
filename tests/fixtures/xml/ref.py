# cases.json 을 libxml2(lxml)·xmltodict 로 확인한 결과 → stdout(JSON)
# docs: 잘 짜였는지, 우리 정렬·압축 결과가 원문과 같은 문서인지(공백 노드를 뺀 C14N 비교), xmltodict.parse 결과
# bad: libxml2 가 거부하는지와 그 줄, jsons: xmltodict.unparse 결과
import json, sys
from lxml import etree
import xmltodict

cases = json.load(open(sys.argv[1], encoding="utf-8"))

def parser(blank):
    return etree.XMLParser(remove_blank_text=blank, resolve_entities=False, no_network=True, load_dtd=False, strip_cdata=False)

def c14n(text):
    root = etree.fromstring(text.encode("utf-8"), parser(True))
    try:
        return etree.tostring(root.getroottree(), method="c14n").decode("utf-8")
    except etree.C14NError:
        # 풀지 않은 엔티티 참조가 있으면 C14N 이 안 된다: 보통 직렬화로 비교
        return etree.tostring(root.getroottree(), encoding="unicode")

def parse(text):
    try:
        etree.fromstring(text.encode("utf-8"), parser(False))
        return {"ok": True}
    except etree.XMLSyntaxError as e:
        return {"ok": False, "line": e.lineno, "msg": e.msg}

out = {"docs": {}, "bad": {}, "jsons": {}}
for k, d in cases["docs"].items():
    src = d["src"]
    r = {"parse": parse(src)}
    base = c14n(src)
    for kind in ("pretty", "minified"):
        v = d[kind]
        r[kind] = "error" if isinstance(v, dict) else (c14n(v) == base)
    try:
        r["xmltodict"] = xmltodict.parse(src.encode("utf-8"))
    except Exception as e:
        r["xmltodict"] = {"error": str(e)}
    out["docs"][k] = r
for k, d in cases["bad"].items():
    out["bad"][k] = parse(d["src"])
for k, d in cases["jsons"].items():
    v = d["value"]
    out["jsons"][k] = {
        "pretty": xmltodict.unparse(v, pretty=True, indent="  "),
        "flat": xmltodict.unparse(v),
        "roundtrip": xmltodict.parse(d["pretty"]) == xmltodict.parse(xmltodict.unparse(v)),
    }
out["xpaths"] = []
for x in cases["xpaths"]:
    root = etree.fromstring(cases["docs"][x["doc"]]["src"].encode("utf-8"), parser(False))
    r = root.getroottree().xpath(x["expr"], namespaces=x["ns"])
    if isinstance(r, list):
        def text(n):
            if isinstance(n, str):
                return str(n)
            if isinstance(n, etree._ProcessingInstruction):
                return n.text or ""
            if isinstance(n, etree._Comment):
                return n.text
            return "".join(n.itertext())
        out["xpaths"].append({"kind": "nodes", "texts": [text(n) for n in r]})
    elif isinstance(r, bool):
        out["xpaths"].append({"kind": "boolean", "value": "true" if r else "false"})
    elif isinstance(r, float):
        out["xpaths"].append({"kind": "number", "value": str(int(r)) if r == int(r) else repr(r)})
    else:
        out["xpaths"].append({"kind": "string", "value": str(r)})
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
print()
