# Python cryptography 로 raw.tsv 사례를 암호화해 {id: 암호문 hex} 를 쓴다 (AEAD 는 Java 처럼 암호문 뒤에 태그)
import json, sys
import cryptography
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM, ChaCha20Poly1305
from cryptography.hazmat.primitives import padding as pad

out = {}
for line in open(sys.argv[1]):
    i, mode, key, iv, aad, padding, pt = line.rstrip('\n').split('\t')
    h = lambda s: b'' if s == '-' else bytes.fromhex(s)
    key, iv, aad, pt = h(key), h(iv), h(aad), h(pt)
    if mode == 'gcm':
        ct = AESGCM(key).encrypt(iv, pt, aad or None)
    elif mode == 'chacha20-poly1305':
        ct = ChaCha20Poly1305(key).encrypt(iv, pt, aad or None)
    else:
        m = {'cbc': lambda: modes.CBC(iv), 'ctr': lambda: modes.CTR(iv), 'ecb': lambda: modes.ECB()}[mode]()
        if padding == '1' and mode in ('cbc', 'ecb'):
            p = pad.PKCS7(128).padder()
            pt = p.update(pt) + p.finalize()
        e = Cipher(algorithms.AES(key), m).encryptor()
        ct = e.update(pt) + e.finalize()
    out[i] = ct.hex()
json.dump(out, open(sys.argv[2], 'w'), indent=1)
open(sys.argv[2], 'a').write('\n')
print('cryptography ' + cryptography.__version__)
