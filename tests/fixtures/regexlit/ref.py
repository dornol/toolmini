# /w/cases.json 의 Python 줄을 실제로 해석한다: ast 로 re.<함수> 호출을 찾아 첫 인자(패턴 값)와, 그 함수가 실제로 flags 로 받는 인자를 평가한다.
# 그리고 시험 문자열마다 찾은 자리(UTF-16)를 남긴다 → /out/ref-python.json (JS 로 옮긴 것과의 비교는 단위 시험)
import ast, json, re, sys
C = json.load(open('/w/cases.json'))
FLAGPOS = {'compile': 1, 'search': 2, 'match': 2, 'fullmatch': 2, 'findall': 2, 'finditer': 2, 'split': 3, 'sub': 4, 'subn': 4}
def u16(s, i):
    return len(s[:i].encode('utf-16-le')) // 2
def find(p, f):
    r = re.compile(p, f)
    return [[[u16(s, m.start()), u16(s, m.end())] for m in r.finditer(s)] for s in C['probes']]
out = []
for c in C['python']:
    call = next(n for n in ast.walk(ast.parse(c['line'])) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr in FLAGPOS)
    pattern = ast.literal_eval(call.args[0])
    pos = FLAGPOS[call.func.attr]
    expr = next((k.value for k in call.keywords if k.arg == 'flags'), call.args[pos] if len(call.args) > pos else None)
    flags = int(eval(compile(ast.Expression(expr), '<f>', 'eval'), {'re': re})) if expr is not None else 0
    names = sorted(n for n, v in [('I', re.I), ('M', re.M), ('S', re.S), ('X', re.X), ('A', re.A)] if flags & v)
    # sub·subn 의 넷째 자리 인자는 count, split 의 셋째는 maxsplit: re.I 를 거기 넣으면 플래그가 아니다
    misplaced = [ast.unparse(a) for i, a in enumerate(call.args[1:], 1) if i != pos and 're.' in ast.unparse(a)]
    r = {'line': c['line'], 'pattern': pattern, 'flags': names, 'misplaced': misplaced}
    try:
        r['finds'] = find(pattern, flags)
    except re.error as e:
        r['error'] = str(e)
    out.append(r)
json.dump(out, open('/out/ref-python.json', 'w'), ensure_ascii=False, indent=1)
print('python ' + sys.version.split()[0])
