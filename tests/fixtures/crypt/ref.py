# crypt.ts 기준값: 실제 도구로 만든 해시 (ref.json) 와, 우리가 만든 해시 검증 (verify 모드)
# 사용: python ref.py make > ref.json  |  python ref.py verify < ours.json
import base64, crypt_r, hashlib, json, subprocess, sys
import bcrypt, argon2
from argon2.low_level import hash_secret, Type
from passlib.hash import apr_md5_crypt, md5_crypt, sha256_crypt, sha512_crypt, django_pbkdf2_sha256, scrypt as pl_scrypt, ldap_sha1

PW = ['password', '', '한글 비밀번호', 'p@$$ w0rd!"\'\\', 'x' * 80, 'é']

def run(*a, inp=None):
    return subprocess.run(a, input=inp, capture_output=True, text=True, check=True).stdout.strip()

def make():
    out = []
    add = lambda algo, pw, h, tool, **kw: out.append(dict(algo=algo, password=pw, hash=h, tool=tool, **kw))
    for pw in PW:
        # openssl passwd: -1 -apr1 -5 -6 (salt 고정)
        for flag, algo in [('-1', 'md5crypt'), ('-apr1', 'apr1'), ('-5', 'sha256crypt'), ('-6', 'sha512crypt')]:
            # openssl 3.5 의 -5·-6 은 빈 비밀번호에 "Error computing password hash" 로 실패한다
            if not pw and flag in ('-5', '-6'): continue
            h = run('openssl', 'passwd', flag, '-salt', 'saltSALT', '-stdin', inp=pw + '\n')
            add(algo, pw, h, 'openssl passwd', salt='saltSALT')
        # crypt(3) (libxcrypt): rounds 지정, 긴 salt(16자 넘으면 잘림), rounds 1000 미만은 1000
        for setting, algo in [('$5$rounds=12345$abcdefghijklmnopXYZ', 'sha256crypt'), ('$6$rounds=999$shortsalt', 'sha512crypt'), ('$6$rounds=5000$explicit', 'sha512crypt'), ('$6$a$', 'sha512crypt')]:
            add(algo, pw, crypt_r.crypt(pw, setting), 'libxcrypt crypt(3)', setting=setting)
        # htpasswd: -B(bcrypt) -m(apr1) -s(SHA1)
        for flag, algo in [('-B', 'bcrypt'), ('-m', 'apr1'), ('-s', 'sha1-htpasswd')]:
            line = run('htpasswd', '-nb', flag, 'u', pw)
            add(algo, pw, line.split(':', 1)[1], 'htpasswd')
        # bcrypt: $2b$ $2a$ $2y$, cost 4·10, 72바이트 넘는 비밀번호
        for prefix in [b'2b', b'2a']:
            add('bcrypt', pw, bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt(rounds=4, prefix=prefix)).decode(), 'python bcrypt')
        add('bcrypt', pw, bcrypt.hashpw(pw.encode()[:72], bcrypt.gensalt(rounds=4)).decode().replace('$2b$', '$2y$', 1), 'python bcrypt ($2y$ 표기)')
        # argon2: id·i·d, 고정 salt (우리 hashPassword 와 같은 값이 나와야 함)
        for t, algo in [(Type.ID, 'argon2id'), (Type.I, 'argon2i'), (Type.D, 'argon2d')]:
            h = hash_secret(pw.encode(), b'fixedsalt0123456', time_cost=2, memory_cost=19456, parallelism=1, hash_len=32, type=t).decode()
            add(algo, pw, h, 'argon2-cffi', salt='fixedsalt0123456', params=dict(iterations=2, memory=19456, parallelism=1))
        add('argon2id', pw, argon2.PasswordHasher(time_cost=3, memory_cost=65536, parallelism=4).hash(pw), 'argon2-cffi PasswordHasher')
        # scrypt (passlib 형식), pbkdf2 (Django 형식), {SHA}
        add('scrypt', pw, pl_scrypt.using(rounds=10, block_size=8, parallelism=1).hash(pw), 'passlib scrypt')
        add('pbkdf2-django', pw, django_pbkdf2_sha256.using(rounds=1000, salt='fixedsalt').hash(pw), 'passlib django_pbkdf2_sha256', salt='fixedsalt', params=dict(pbkdf2Iterations=1000))
        add('pbkdf2-django', pw, django_pbkdf2_sha256.using(rounds=600000).hash(pw), 'passlib django_pbkdf2_sha256')
        add('sha1-htpasswd', pw, ldap_sha1.hash(pw), 'passlib ldap_sha1')
        # scrypt 고정 salt: hashlib 으로
        dk = hashlib.scrypt(pw.encode(), salt=b'fixedsalt', n=2**10, r=8, p=1, dklen=32)
        b = lambda x: base64.b64encode(x).decode().rstrip('=')
        add('scrypt', pw, f'$scrypt$ln=10,r=8,p=1${b(b"fixedsalt")}${b(dk)}', 'hashlib scrypt', salt='fixedsalt', params=dict(ln=10, r=8, parallelism=1))
    json.dump(dict(versions=dict(openssl=run('openssl', 'version'), bcrypt=bcrypt.__version__, argon2=argon2.__version__, htpasswd=run('sh', '-c', 'dpkg -s apache2-utils | grep ^Version'), libxcrypt=run('sh', '-c', 'dpkg -s libcrypt1 | grep ^Version')), cases=out), sys.stdout, ensure_ascii=False, indent=1)

def verify():
    res = []
    for c in json.load(sys.stdin):
        h, pw = c['hash'], c['password']
        a = c['algo']
        try:
            if a == 'bcrypt': ok = bcrypt.checkpw(pw.encode()[:72], h.encode())
            elif a.startswith('argon2'):
                try: ok = argon2.PasswordHasher().verify(h, pw)
                except argon2.exceptions.VerifyMismatchError: ok = False
            elif a in ('sha256crypt', 'sha512crypt', 'md5crypt'): ok = crypt_r.crypt(pw, h) == h
            elif a == 'apr1': ok = apr_md5_crypt.verify(pw, h)
            elif a == 'scrypt': ok = pl_scrypt.verify(pw, h)
            elif a == 'pbkdf2-django': ok = django_pbkdf2_sha256.verify(pw, h)
            elif a == 'sha1-htpasswd': ok = ldap_sha1.verify(pw, h)
        except Exception as e:
            ok = f'ERR {type(e).__name__}: {e}'
        res.append(ok)
    json.dump(res, sys.stdout)

{'make': make, 'verify': verify}[sys.argv[1]]()
