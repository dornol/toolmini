# ssh-keygen 이 만든 키(/w/<이름>)를 Python cryptography 로 읽어 개인키 JWK 와 jwcrypto 의 RFC 7638 지문을 /out/<이름>.json 에 쓴다
import base64, json, subprocess, sys
from cryptography.hazmat.primitives.serialization import load_ssh_private_key
from cryptography.hazmat.primitives.asymmetric import rsa, ec, ed25519
from jwcrypto import jwk as J

def b64u(n, size=None):
    if isinstance(n, int):
        n = n.to_bytes(size or (n.bit_length() + 7) // 8, 'big')
    return base64.urlsafe_b64encode(n).rstrip(b'=').decode()

for name in sys.argv[1:]:
    raw = open(f'/w/{name}', 'rb').read()
    k = load_ssh_private_key(raw, None)
    if isinstance(k, rsa.RSAPrivateKey):
        p = k.private_numbers(); pub = p.public_numbers
        d = {'kty': 'RSA', 'n': b64u(pub.n), 'e': b64u(pub.e), 'd': b64u(p.d), 'p': b64u(p.p), 'q': b64u(p.q), 'dp': b64u(p.dmp1), 'dq': b64u(p.dmq1), 'qi': b64u(p.iqmp)}
    elif isinstance(k, ec.EllipticCurvePrivateKey):
        size = (k.curve.key_size + 7) // 8
        p = k.private_numbers(); pub = p.public_numbers
        d = {'kty': 'EC', 'crv': {'secp256r1': 'P-256', 'secp384r1': 'P-384', 'secp521r1': 'P-521'}[k.curve.name], 'x': b64u(pub.x, size), 'y': b64u(pub.y, size), 'd': b64u(p.private_value, size)}
    else:
        from cryptography.hazmat.primitives import serialization as S
        seed = k.private_bytes(S.Encoding.Raw, S.PrivateFormat.Raw, S.NoEncryption())
        pubb = k.public_key().public_bytes(S.Encoding.Raw, S.PublicFormat.Raw)
        d = {'kty': 'OKP', 'crv': 'Ed25519', 'x': b64u(pubb), 'd': b64u(seed)}
    fp = subprocess.run(['ssh-keygen', '-l', '-E', 'sha256', '-f', f'/w/{name}.pub'], capture_output=True, text=True).stdout.split()[1]
    out = {'jwk': d, 'thumbprint': J.JWK(**d).thumbprint(), 'fingerprint': fp, 'openssh': raw.decode(), 'pub': open(f'/w/{name}.pub').read()}
    json.dump(out, open(f'/out/{name}.json', 'w'), indent=1)
    open(f'/out/{name}.json', 'a').write('\n')
