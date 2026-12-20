# ip.ts 기준값: cases.json 을 Python ipaddress 로 계산한 결과 (JSON)
import ipaddress as I, json, sys

def err(f):
    try: return f()
    except (ValueError, TypeError) as e: return {'error': type(e).__name__}

def addr(s):
    a = I.ip_address(s)
    return dict(v=a.version, str=str(a), exploded=a.exploded, reverse=a.reverse_pointer, is_global=a.is_global, is_private=a.is_private)

def net(s):
    n = I.ip_network(s, strict=False)
    strict = err(lambda: str(I.ip_network(s)))
    hosts = list(n.hosts()) if n.num_addresses <= 4 else None
    r = dict(v=n.version, str=str(n), network=str(n.network_address), broadcast=str(n.broadcast_address), netmask=str(n.netmask), hostmask=str(n.hostmask),
             num=str(n.num_addresses), hostBits=isinstance(strict, dict), is_global=n.is_global, is_private=n.is_private)
    if n.version == 4:
        if hosts is not None: r['hosts'] = [str(h) for h in hosts]
        else: r['hosts'] = [str(n.network_address + 1), str(n.broadcast_address - 1)]
    return r

cases = json.load(open(sys.argv[1]))
out = dict(python=sys.version.split()[0])
out['addr'] = {s: err(lambda: addr(s)) for s in cases['addr']}
out['net'] = {s: err(lambda: net(s)) for s in cases['net']}
out['subnets'] = [dict(count=str(2 ** (p - I.ip_network(n).prefixlen)), first=[str(x) for x in list(__import__('itertools').islice(I.ip_network(n).subnets(new_prefix=p), 8))]) for n, p in cases['subnets']]
out['range'] = [[str(x) for x in I.summarize_address_range(I.ip_address(a), I.ip_address(b))] for a, b in cases['range']]
out['collapse'] = [[str(x) for x in I.collapse_addresses([I.ip_network(x) for x in l])] for l in cases['collapse']]
out['exclude'] = [err(lambda: sorted((str(x) for x in I.ip_network(a).address_exclude(I.ip_network(b))), key=lambda s: I.ip_network(s))) for a, b in cases['exclude']]
json.dump(out, sys.stdout, ensure_ascii=False, indent=1, sort_keys=True)
