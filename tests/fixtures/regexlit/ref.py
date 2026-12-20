# /w/cases.json 의 Python 줄을 실제로 해석한다: ast 로 re.<함수> 호출을 찾아 첫 인자(패턴 값)와, 그 함수가 실제로 flags 로 받는 인자를 평가한다.
# 그리고 우리 해석(패턴·i/m/s 플래그)으로 컴파일한 것과 원래 것이 시험 문자열에서 같게 찾는지 본다 → /out/ref-python.json
import ast, json, re, sys
C = json.load(open('/w/cases.json'))
FLAGPOS = {'compile': 1, 'search': 2, 'match': 2, 'fullmatch': 2, 'findall': 2, 'finditer': 2, 'split': 3, 'sub': 4, 'subn': 4}
OURS = {'i': re.I, 'm': re.M, 's': re.S}
def find(p, f):
    return [[(m.start(), m.end()) for m in re.compile(p, f).finditer(s)] for s in C['probes']]
out = []
for c in C['python']:
    call = next(n for n in ast.walk(ast.parse(c['line'])) if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr in FLAGPOS)
    pattern = ast.literal_eval(call.args[0])
    pos = FLAGPOS[call.func.attr]
    expr = next((k.value for k in call.keywords if k.arg == 'flags'), call.args[pos] if len(call.args) > pos else None)
    flags = int(eval(compile(ast.Expression(expr), '<f>', 'eval'), {'re': re})) if expr is not None else 0
    names = sorted(n for n, v in [('I', re.I), ('M', re.M), ('S', re.S), ('X', re.X)] if flags & v)
    # sub·subn 의 넷째 자리 인자는 count, split 의 셋째는 maxsplit: re.I 를 거기 넣으면 플래그가 아니다
    misplaced = [ast.unparse(a) for i, a in enumerate(call.args[1:], 1) if i != pos and 're.' in ast.unparse(a)]
    r = {'line': c['line'], 'pattern': pattern, 'flags': names, 'misplaced': misplaced}
    o = c['ours']
    if o:
        of = 0
        for ch in o['flags']:
            of |= OURS.get(ch, 0)
        # 우리는 이름 그룹을 JS 문법으로 옮기므로, Python 에서 돌릴 때만 되돌린다
        back = re.sub(r'\\k<(\w+)>', r'(?P=\1)', re.sub(r'\(\?<(\w+)>', r'(?P<\1>', o['pattern']))
        r['samePattern'] = back == pattern
        r['sameMatches'] = find(back, of) == find(pattern, flags)
    out.append(r)
json.dump(out, open('/out/ref-python.json', 'w'), ensure_ascii=False, indent=1)
print('python ' + sys.version.split()[0])
