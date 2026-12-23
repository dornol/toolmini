# 큰 입력 한도의 기준: libxml2(lxml) 요소 중첩 한도(기본·huge_tree), Python tomllib 배열 중첩, jsonschema 재귀 $ref 깊이를 이분 탐색으로 → JSON
# (libxml2 는 정해진 숫자, Python 둘은 호출 스택 1000 프레임에 걸리는 것이라 부르는 쪽 깊이에 따라 몇 단계 달라진다: 오류는 10단계 넘겨서 적는다)
import sys, json, importlib.metadata as md
import lxml.etree as ET, tomllib, jsonschema

def last_ok(ok, lo, hi):
    """ok(lo) 는 참, ok(hi) 는 거짓일 때 참인 가장 큰 값"""
    assert ok(lo) and not ok(hi), (lo, hi)
    while hi - lo > 1:
        m = (lo + hi) // 2
        if ok(m): lo = m
        else: hi = m
    return lo

def try_(f):
    try:
        f(); return True
    except Exception:
        return False

def err(f):
    try:
        f(); return None
    except Exception as e:
        return type(e).__name__ + ": " + str(e).split(",")[0][:90]

xml = lambda d: ("<a>" * d + "</a>" * d).encode()
huge = ET.XMLParser(huge_tree=True)
REC = {"$ref": "#/$defs/n", "$defs": {"n": {"anyOf": [{"type": "integer"}, {"type": "array", "items": {"$ref": "#/$defs/n"}}]}}}
def nest(d):
    v = 0
    for _ in range(d): v = [v]
    return v
V = jsonschema.Draft202012Validator(REC)
out = {
    "versions": {"python": sys.version.split()[0], "lxml": md.version("lxml"), "libxml2": ".".join(map(str, ET.LIBXML_VERSION)), "jsonschema": md.version("jsonschema")},
    "libxml2_default": last_ok(lambda d: try_(lambda: ET.fromstring(xml(d))), 1, 5000),
    "libxml2_huge": last_ok(lambda d: try_(lambda: ET.fromstring(xml(d), huge)), 1, 20000),
    "tomllib_array": last_ok(lambda d: try_(lambda: tomllib.loads("a = " + "[" * d + "]" * d)), 1, 5000),
    "tomllib_inline": last_ok(lambda d: try_(lambda: tomllib.loads("a = " + "{b=" * d + "1" + "}" * d)), 1, 5000),
    "jsonschema_ref": last_ok(lambda d: try_(lambda: V.validate(nest(d))), 1, 2000),
}
out["errors"] = {
    "libxml2_default": err(lambda: ET.fromstring(xml(out["libxml2_default"] + 1))),
    "libxml2_huge": err(lambda: ET.fromstring(xml(out["libxml2_huge"] + 1), huge)),
    "tomllib_array": err(lambda: tomllib.loads("a = " + "[" * (out["tomllib_array"] + 10) + "]" * (out["tomllib_array"] + 10))),
    "jsonschema_ref": err(lambda: V.validate(nest(out["jsonschema_ref"] + 10))),
}
json.dump(out, sys.stdout, indent=1, ensure_ascii=False)
print()
