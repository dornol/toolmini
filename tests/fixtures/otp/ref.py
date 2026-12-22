# cases.json → ref.json: oathtool(oath-toolkit) 와 pyotp 가 낸 TOTP·HOTP 코드, pyotp 가 읽은 otpauth 주소
import json, subprocess, sys, hashlib
import pyotp

c = json.load(open(sys.argv[1], encoding="utf-8"))
H = {"SHA1": hashlib.sha1, "SHA256": hashlib.sha256, "SHA512": hashlib.sha512}
out = {"totp": [], "hotp": [], "uris": []}
for x in c["totp"]:
    py = pyotp.TOTP(x["secret"], digits=x["digits"], digest=H[x["algo"]], interval=x["period"]).at(x["t"])
    oa = subprocess.run(["oathtool", f"--totp={x['algo'].lower()}", "-d", str(x["digits"]), "-s", f"{x['period']}s", "-N", f"@{x['t']}", "-b", x["secret"]], capture_output=True, text=True).stdout.strip()
    out["totp"].append({"pyotp": py, "oathtool": oa})
for x in c["hotp"]:
    py = pyotp.HOTP(x["secret"]).at(x["counter"])
    oa = subprocess.run(["oathtool", "-c", str(x["counter"]), "-b", x["secret"]], capture_output=True, text=True).stdout.strip()
    out["hotp"].append({"pyotp": py, "oathtool": oa})
for u in c["uris"]:
    o = pyotp.parse_uri(u)
    out["uris"].append({"secret": o.secret, "name": o.name, "issuer": o.issuer, "digits": o.digits, "digest": o.digest().name, "interval": getattr(o, "interval", None), "counter": getattr(o, "initial_count", None)})
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
print()
