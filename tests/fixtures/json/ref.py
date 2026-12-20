# JSONTestSuite 의 y_ 파일을 Python json 으로 읽어, 중복 키·숫자 원문을 보존한 정규형으로 /out/ref-python.json 에 쓴다
# 정규형: 객체 {"o": [[키, 값]...]}, 배열 {"a": [...]}, 문자열 {"s": 글}, 숫자 {"n": 원문}, true/false/null 그대로
import json, os, sys
D = '/fx/JSONTestSuite/test_parsing'
num = lambda s: {'n': s}
def canon(v):
    if isinstance(v, Obj):
        return {'o': [[k, canon(x)] for k, x in v]}
    if isinstance(v, list):
        return {'a': [canon(x) for x in v]}
    if isinstance(v, str):
        return {'s': v}
    return v
class Obj(list):
    pass
out = {}
for f in sorted(os.listdir(D)):
    if not f.startswith('y_'):
        continue
    v = json.loads(open(f'{D}/{f}', 'rb').read(), object_pairs_hook=Obj, parse_int=num, parse_float=num)
    out[f] = canon(v)
# 문자열은 외로운 surrogate 가 있을 수 있어 \\uXXXX 로 (ensure_ascii)
json.dump(out, open('/out/ref-python.json', 'w'), indent=1, sort_keys=True)
open('/out/ref-python.json', 'a').write('\n')
import platform
print('python', platform.python_version())
