# /g/in/* 를 Python hashlib·zlib·hmac, pycryptodome(Keccak·RIPEMD-160), blake3, xxhash, openssl(SM3·Whirlpool) 로 해시 → /out/ref.json
import hashlib, hmac, json, os, subprocess, sys, zlib
sys.path.insert(0, '/pip')
import blake3, xxhash
from Crypto.Hash import keccak, RIPEMD160

def ossl(alg, path, legacy=False):
    cmd = ['openssl', 'dgst', '-' + alg, '-r'] + (['-provider', 'legacy', '-provider', 'default'] if legacy else []) + [path]
    return subprocess.run(cmd, capture_output=True, text=True, check=True).stdout.split()[0]

out = {'hash': {}, 'hmac': {}}
for n in sorted(os.listdir('/g/in')):
    p = '/g/in/' + n
    d = open(p, 'rb').read()
    k = keccak.new(digest_bits=256); k.update(d)
    r = RIPEMD160.new(); r.update(d)
    out['hash'][n] = {
        'MD5': hashlib.md5(d).hexdigest(), 'SHA-1': hashlib.sha1(d).hexdigest(), 'SHA-224': hashlib.sha224(d).hexdigest(),
        'SHA-256': hashlib.sha256(d).hexdigest(), 'SHA-384': hashlib.sha384(d).hexdigest(), 'SHA-512': hashlib.sha512(d).hexdigest(),
        'SHA3-256': hashlib.sha3_256(d).hexdigest(), 'SHA3-512': hashlib.sha3_512(d).hexdigest(), 'Keccak-256': k.hexdigest(),
        'BLAKE2b-512': hashlib.blake2b(d).hexdigest(), 'BLAKE2s-256': hashlib.blake2s(d).hexdigest(), 'BLAKE3': blake3.blake3(d).hexdigest(),
        'RIPEMD-160': r.hexdigest(), 'SM3': ossl('sm3', p), 'Whirlpool': ossl('whirlpool', p, True),
        'CRC32': '%08x' % (zlib.crc32(d) & 0xffffffff), 'xxHash64': xxhash.xxh64(d).hexdigest(),
    }
H = {'HMAC-MD5': 'md5', 'HMAC-SHA1': 'sha1', 'HMAC-SHA256': 'sha256', 'HMAC-SHA384': 'sha384', 'HMAC-SHA512': 'sha512', 'HMAC-SHA3-256': 'sha3_256'}
for kn in sorted(os.listdir('/g/key')):
    key = open('/g/key/' + kn, 'rb').read()
    for n in ['empty', 'abc', 'korean', 'r137', 'big']:
        d = open('/g/in/' + n, 'rb').read()
        out['hmac'][f'{kn}/{n}'] = {a: hmac.new(key, d, h).hexdigest() for a, h in H.items()}
json.dump(out, open('/out/ref.json', 'w'), indent=1, sort_keys=True)
import Crypto, ssl
print(f'Python {sys.version.split()[0]}, {ssl.OPENSSL_VERSION}, pycryptodome {Crypto.__version__}, blake3 {blake3.__version__}, xxhash {xxhash.VERSION}')
