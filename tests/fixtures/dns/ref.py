# BIND 에 질의해 checkdmarc 결과(SPF·DMARC)와 ipaddress 역방향 이름을 /out/ref-python.json 에 쓴다. 사용: python ref.py <BIND IP>
import json, sys, ipaddress, importlib.metadata
import checkdmarc.spf as spf, checkdmarc.dmarc as dmarc
ns = [sys.argv[1]]
R = json.load(open('/fx/records.json'))
out = {'spf': {}, 'dmarc': {}, 'ptr': {}}
for r in R['txt']:
    d = r['name'].replace('_dmarc.', '') + '.example.test'
    if r.get('spf'):
        try:
            res = spf.check_spf(d, nameservers=ns, timeout=3)
            out['spf'][r['name']] = {'valid': res.get('valid'), 'record': res.get('record'), 'lookups': res.get('dns_lookups'), 'error': res.get('error'), 'all': (res.get('parsed') or {}).get('all'), 'warnings': res.get('warnings', [])}
        except Exception as e:
            out['spf'][r['name']] = {'valid': False, 'error': f'{type(e).__name__}: {e}'}
    if r.get('dmarc'):
        rec = r['txt'][0]
        try:
            p = dmarc.parse_dmarc_record(rec, d, nameservers=ns, timeout=3)
            out['dmarc'][r['name']] = {'valid': True, 'tags': {k: (v.get('value') if isinstance(v, dict) else v) for k, v in p['tags'].items()}, 'warnings': p.get('warnings', [])}
        except Exception as e:
            out['dmarc'][r['name']] = {'valid': False, 'error': f'{type(e).__name__}: {e}'}
for ip in R['ips']:
    try:
        out['ptr'][ip] = ipaddress.ip_address(ip).reverse_pointer
    except ValueError:
        out['ptr'][ip] = None
json.dump(out, open('/out/ref-python.json', 'w'), indent=1, ensure_ascii=False, default=str)
open('/out/ref-python.json', 'a').write('\n')
print('checkdmarc ' + importlib.metadata.version('checkdmarc'))
