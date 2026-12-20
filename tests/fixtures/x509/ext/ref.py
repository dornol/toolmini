# /o/*.pem 을 Python cryptography 로 읽어 비교할 구조를 /o/ref.json 에 쓴다
import base64, json, os, sys
sys.path.insert(0, '/pip')
import cryptography
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa, ed25519, ed448
from cryptography.x509.oid import ExtensionOID

def colon(b): return ':'.join('%02X' % x for x in b)
def rdns(name): return [[[a.oid.dotted_string, a.value if isinstance(a.value, str) else a.value.hex()] for a in r] for r in name.rdns]

def gname(g):
    if isinstance(g, x509.DNSName): return ['DNS', g.value]
    if isinstance(g, x509.RFC822Name): return ['email', g.value]
    if isinstance(g, x509.UniformResourceIdentifier): return ['URI', g.value]
    if isinstance(g, x509.IPAddress): return ['IP', str(g.value)]
    if isinstance(g, x509.RegisteredID): return ['RID', g.value.dotted_string]
    if isinstance(g, x509.DirectoryName): return ['DirName', rdns(g.value)]
    if isinstance(g, x509.OtherName):
        v = g.value
        return ['other', g.type_id.dotted_string, v[2:].decode() if v[0] == 0x0c else v.hex()]
    return ['?', repr(g)]

KU = ['digital_signature', 'content_commitment', 'key_encipherment', 'data_encipherment', 'key_agreement', 'key_cert_sign', 'crl_sign', 'encipher_only', 'decipher_only']
def ext_value(e):
    v = e.value
    if isinstance(v, (x509.SubjectAlternativeName, x509.IssuerAlternativeName)): return [gname(g) for g in v]
    if isinstance(v, x509.KeyUsage):
        out = []
        for k in KU:
            try:
                if getattr(v, k): out.append(k)
            except ValueError: pass
        return out
    if isinstance(v, x509.ExtendedKeyUsage): return [o.dotted_string for o in v]
    if isinstance(v, x509.BasicConstraints): return {'ca': v.ca, 'pathLen': v.path_length}
    if isinstance(v, x509.SubjectKeyIdentifier): return colon(v.digest)
    if isinstance(v, x509.AuthorityKeyIdentifier):
        return {'id': colon(v.key_identifier) if v.key_identifier else None, 'issuer': [gname(g) for g in v.authority_cert_issuer or []], 'serial': v.authority_cert_serial_number}
    if isinstance(v, x509.CRLDistributionPoints): return [[gname(g) for g in dp.full_name or []] for dp in v]
    if isinstance(v, x509.AuthorityInformationAccess): return [[d.access_method.dotted_string, gname(d.access_location)] for d in v]
    if isinstance(v, x509.CertificatePolicies):
        out = []
        for p in v:
            cps, notes = [], []
            for q in p.policy_qualifiers or []:
                if isinstance(q, str): cps.append(q)
                else: notes.append({'text': q.explicit_text, 'org': q.notice_reference.organization if q.notice_reference else None, 'numbers': q.notice_reference.notice_numbers if q.notice_reference else None})
            out.append({'oid': p.policy_identifier.dotted_string, 'cps': cps, 'notices': notes})
        return out
    if isinstance(v, x509.TLSFeature): return [f.value for f in v]
    if isinstance(v, x509.NameConstraints):
        return {'permitted': [gname(g) if not isinstance(g, x509.IPAddress) else ['IP', str(g.value)] for g in v.permitted_subtrees or []], 'excluded': [gname(g) for g in v.excluded_subtrees or []]}
    if isinstance(v, x509.InhibitAnyPolicy): return v.skip_certs
    if isinstance(v, x509.PolicyConstraints): return {'requireExplicitPolicy': v.require_explicit_policy, 'inhibitPolicyMapping': v.inhibit_policy_mapping}
    if isinstance(v, x509.UnrecognizedExtension): return {'raw': v.value.hex()}
    return {'?': repr(v)}

def key(pk):
    if isinstance(pk, rsa.RSAPublicKey): return {'type': 'RSA', 'bits': pk.key_size, 'e': pk.public_numbers().e}
    if isinstance(pk, ec.EllipticCurvePublicKey): return {'type': 'EC', 'bits': pk.key_size, 'curve': pk.curve.name}
    if isinstance(pk, ed25519.Ed25519PublicKey): return {'type': 'Ed25519'}
    if isinstance(pk, ed448.Ed448PublicKey): return {'type': 'Ed448'}
    return {'type': '?'}

def common(o, der):
    pk = o.public_key()
    spki = pk.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    h = hashes.Hash(hashes.SHA256()); h.update(spki)
    return {
        'subject': rdns(o.subject), 'subject4514': o.subject.rfc4514_string(), 'sigAlg': o.signature_algorithm_oid.dotted_string, 'key': key(pk),
        'spkiSha256': base64.b64encode(h.finalize()).decode(),
        'extensions': [{'oid': e.oid.dotted_string, 'critical': e.critical, 'value': ext_value(e)} for e in o.extensions],
    }

out = {}
for f in sorted(os.listdir('/o')):
    if not f.endswith('.pem'): continue
    data = open('/o/' + f, 'rb').read()
    if b'CERTIFICATE REQUEST' in data:
        r = x509.load_pem_x509_csr(data)
        d = common(r, r.public_bytes(serialization.Encoding.DER))
        d['kind'] = 'csr'
        d['attributes'] = [[a.oid.dotted_string, a.value.decode()] for a in r.attributes if a.oid.dotted_string != '1.2.840.113549.1.9.14']
    else:
        c = x509.load_pem_x509_certificate(data)
        der = c.public_bytes(serialization.Encoding.DER)
        d = common(c, der)
        d.update({'kind': 'certificate', 'version': c.version.value + 1, 'serial': str(c.serial_number), 'issuer': rdns(c.issuer), 'issuer4514': c.issuer.rfc4514_string(),
                  'notBefore': c.not_valid_before_utc.isoformat(), 'notAfter': c.not_valid_after_utc.isoformat(),
                  'sha1': colon(c.fingerprint(hashes.SHA1())), 'sha256': colon(c.fingerprint(hashes.SHA256()))})
    out[f] = d
json.dump(out, open('/o/ref.json', 'w'), indent=1, ensure_ascii=False, sort_keys=True)
print('Python cryptography ' + cryptography.__version__)
