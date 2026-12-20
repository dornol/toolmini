# Python 3.14 uuid·python-ulid 로 시험 ID 를 만들고 해석해 /out/ref-python.json 에 쓴다.
# 사용: python ref.py [/w/ours.txt — 우리가 만든 ID (한 줄에 하나), 있으면 해석해 /out/ours-python.json]
import json, sys, uuid, datetime, importlib.metadata
from ulid import ULID

def info(u):
    u = uuid.UUID(u) if isinstance(u, str) else u
    d = {'uuid': str(u), 'version': u.version, 'variant': u.variant}
    if u.version in (1, 6):
        d['time100ns'] = u.time  # 1582-10-15 부터 100ns
    if u.version == 7:
        d['timeMs'] = u.time  # 3.14: v7 은 unix ms
    return d

def at(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.UTC)

out = {'uuid': [], 'ulid': []}
NODE = 0x0242ac110002
# v1: 정해 둔 시각(100ns)으로 필드를 맞춰 만든다 (uuid1 은 지금 시각만 받음)
for t100 in [0x1F0E1D2C3B4A596, 122192928000000000 + 17345678901234567, 122192928000000000 + 9999, 122192928000000000 - 10_000 * 86400_000, 0x0FFFFFFFFFFFFFFF]:
    low, mid, hi = t100 & 0xFFFFFFFF, (t100 >> 32) & 0xFFFF, (t100 >> 48) & 0x0FFF
    out['uuid'].append(info(uuid.UUID(fields=(low, mid, hi | 0x1000, 0x80 | 0x3F, 0x21, NODE))))
out['uuid'].append(info(uuid.uuid1(node=NODE, clock_seq=0x1234)))
out['uuid'].append(info(uuid.uuid6(node=NODE, clock_seq=0x1234)))
for name in ['example.com', 'https://toolmini.test/a', '한글']:
    out['uuid'].append(info(uuid.uuid3(uuid.NAMESPACE_URL, name)))
    out['uuid'].append(info(uuid.uuid5(uuid.NAMESPACE_DNS, name)))
out['uuid'].append(info(uuid.uuid4()))
out['uuid'].append(info(uuid.uuid7()))
out['uuid'].append(info(uuid.uuid8(b'\x01' * 16)) if False else info(uuid.uuid8(0x123456789abc, 0xdef, 0x0123456789abcdef)))
out['uuid'].append(info(uuid.NIL))
out['uuid'].append(info(uuid.MAX))
# v7: 정한 ms 로 (48비트 ms 를 앞에 두고 버전·변형 비트)
for ms in [0, 1, 1734567890123, 1734567890123 + 1, 2**48 - 1]:
    b = bytearray(uuid.uuid4().bytes)
    b[0:6] = ms.to_bytes(6, 'big')
    b[6] = (b[6] & 0x0F) | 0x70
    out['uuid'].append(info(uuid.UUID(bytes=bytes(b))))
# 변형(variant) 비트가 다른 것
for v in ['00000000-0000-4000-0000-000000000000', '00000000-0000-4000-c000-000000000000', '00000000-0000-4000-e000-000000000000']:
    out['uuid'].append(info(v))
# ULID
for ms in [0, 1734567890123, 2**48 - 1]:
    u = ULID.from_timestamp(ms / 1000)
    out['ulid'].append({'ulid': str(u), 'timeMs': u.milliseconds, 'uuid': str(u.to_uuid())})
for s in ['01ARZ3NDEKTSV4RRFFQ69G5FAV', '7ZZZZZZZZZZZZZZZZZZZZZZZZZ', '00000000000000000000000000']:
    u = ULID.from_str(s)
    out['ulid'].append({'ulid': str(u), 'timeMs': u.milliseconds, 'uuid': str(u.to_uuid())})
json.dump(out, open('/out/ref-python.json', 'w'), indent=1)
open('/out/ref-python.json', 'a').write('\n')
if len(sys.argv) > 1:
    res = []
    for line in open(sys.argv[1]).read().split():
        if len(line) == 26:
            u = ULID.from_str(line)
            res.append({'id': line, 'timeMs': u.milliseconds, 'uuid': str(u.to_uuid())})
        else:
            res.append({'id': line, **info(line)})
    json.dump(res, open('/out/ours-python.json', 'w'), indent=1)
print('python', sys.version.split()[0], '/ python-ulid', importlib.metadata.version('python-ulid'))
