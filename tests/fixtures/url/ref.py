# url.ts 기준값: cases.json 을 Python urllib.parse 로 (quote·quote_plus·unquote·unquote_plus·parse_qsl, idna)
import json, sys
from urllib.parse import quote, quote_plus, unquote, unquote_plus, parse_qsl
C = json.load(open(sys.argv[1], encoding='utf-8'))
CS = {'utf-8': 'utf-8', 'euc-kr': 'euc-kr', 'cp949': 'cp949'}
def q(f, s, cs, **kw):
    try: return f(s, encoding=cs, errors='strict', **kw)
    except UnicodeEncodeError: return {'unmappable': True, 'replaced': f(s, encoding=cs, errors='replace', **kw)}
out = {'python': sys.version.split()[0], 'rfc3986': {}, 'form': {}, 'decode': {}, 'decodePlus': {}, 'punycode': {}, 'query': {}}
for cs in CS:
    out['rfc3986'][cs] = {s: q(quote, s, cs, safe='~') for s in C['encode']}
    out['form'][cs] = {s: q(quote_plus, s, cs, safe='*') for s in C['encode']}
    out['decode'][cs] = {s: unquote(s, encoding=cs, errors='replace') for s in C['decode']}
    out['decodePlus'][cs] = {s: unquote_plus(s, encoding=cs, errors='replace') for s in C['decode']}
    out['query'][cs] = {s: parse_qsl(s, keep_blank_values=True, encoding=cs, errors='replace') for s in C['query']}
for s in C['punycode']:
    out['punycode'][s] = s.encode('ascii').decode('idna') if False else __import__('codecs').decode(s[4:].encode(), 'punycode')
json.dump(out, sys.stdout, ensure_ascii=False, indent=1, sort_keys=True)
