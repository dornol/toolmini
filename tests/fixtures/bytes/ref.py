# Python 기준: struct(정수·실수 BE·LE), repr(bytes), 우리 b'' 표기를 eval 한 값 → /out/ref-python.json
import json, struct, sys
C = json.load(open('/w/cases.json'))
ours = json.load(open('/w/ours-python.json'))
fmt = {'int8': 'b', 'uint8': 'B', 'int16': 'h', 'uint16': 'H', 'int32': 'i', 'uint32': 'I', 'int64': 'q', 'uint64': 'Q'}
out = {'ints': {}, 'f64': {}, 'f32': {}, 'repr': [], 'eval': []}
for t, v in C['ints']:
    out['ints'][f'{t} {v}'] = [struct.pack('>' + fmt[t], int(v)).hex(), struct.pack('<' + fmt[t], int(v)).hex()]
for h in C['f64'][:200]:
    d = struct.unpack('>d', bytes.fromhex(h))[0]
    out['f64'][h] = struct.pack('<d', d).hex()
for h in C['f32'][:200]:
    f = struct.unpack('>f', bytes.fromhex(h))[0]
    out['f32'][h] = struct.pack('<f', f).hex() if f == f else None  # NaN 은 비트가 바뀔 수 있음
for b in C['byteArrays']:
    out['repr'].append(repr(bytes(b)))
for lit in ours:
    out['eval'].append(list(eval(lit, {'__builtins__': {}})))
json.dump(out, open('/out/ref-python.json', 'w'), indent=0)
print('python ' + sys.version.split()[0])
