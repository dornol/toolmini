# 카드번호 Luhn(python-stdnum)·IPv6(ipaddress) 판정 → /out/py-checks.json
import json, ipaddress
from stdnum import luhn
c = json.load(open('/g/checks.json'))
def v6(s):
    try:
        ipaddress.IPv6Address(s.split('%')[0])
        return True
    except ValueError:
        return False
json.dump({'cards': {x: luhn.is_valid(x) for x in c['cards']}, 'ipv6': {x: v6(x) for x in c['ipv6']}}, open('/out/py-checks.json', 'w'))
