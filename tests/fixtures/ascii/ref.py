# cases.json 의 우리 출력을 Python 이 읽은 결과, Python 이 만든 표기(우리 decode 가 읽을 것), 표의 기준값
# python ref.py cases.json > ref-python.json   (tinycss2 필요)
import ast, html, html.entities, json, sys, unicodedata, urllib.parse, codecs
import tinycss2

def css(o):
    rule = tinycss2.parse_one_rule('a{content:' + o + '}')
    toks = [t for t in tinycss2.parse_component_value_list(tinycss2.serialize(rule.content)) if t.type == 'string']
    for d in tinycss2.parse_blocks_contents(rule.content):
        if d.type == 'declaration':
            return ''.join(t.value for t in d.value if t.type == 'string')

def attempt(f):
    try:
        return f()
    except Exception as e:
        return {'error': type(e).__name__}

cases = json.load(open(sys.argv[1]))
read = []
for c in cases:
    o = c['out']
    read.append({
        '\\U': attempt(lambda: ast.literal_eval("'" + o['\\U'] + "'")),
        '\\x': attempt(lambda: ast.literal_eval("b'" + o['\\x'] + "'").decode('utf-8')),
        '%': attempt(lambda: urllib.parse.unquote(o['%'], errors='strict')),
        '&#': html.unescape(o['&#']),
        '&#x': html.unescape(o['&#x']),
        'css': attempt(lambda: css(o['css'])),
    })

# Python 이 찍는 표기 (ASCII 밖 글자만 있는 문자열로: 우리 decode 는 코드만 읽는다)
made = {}
for s in ['한글😀é', '  \U0010ffff']:
    made[s] = {
        'ascii': ascii(s)[1:-1],
        'json': json.dumps(s)[1:-1],
        'quote': urllib.parse.quote(s, safe=''),
        'bytes': repr(s.encode('utf-8'))[2:-1],
        'xmlcharref': s.encode('ascii', 'xmlcharrefreplace').decode(),
    }

# 표 기준: 제어 문자 이름(유니코드 별칭), windows-1252, HTML 엔티티 이름
def lookup(n):
    try:
        return ord(unicodedata.lookup(n))
    except KeyError:
        return None
cp1252 = {}
for b in range(0x80, 0xa0):
    try:
        cp1252[b] = ord(bytes([b]).decode('cp1252'))
    except UnicodeDecodeError:
        cp1252[b] = None
entities = {n[:-1]: ord(v) for n, v in html.entities.html5.items() if n.endswith(';') and len(v) == 1}
out = {'read': read, 'made': made, 'cp1252': cp1252, 'entities': entities,
       'controlAliases': {n: lookup(n) for n in sys.argv[2:]}}
print(json.dumps(out, ensure_ascii=False, indent=1))
