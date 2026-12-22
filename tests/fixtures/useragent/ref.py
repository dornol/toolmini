# Python ua-parser(uap-core 정규식) 로 uas.txt 의 줄마다 브라우저·OS·기기 → ref.json
import json, sys
from ua_parser import parse
out = []
for line in open(sys.argv[1], encoding="utf-8").read().splitlines():
    r = parse(line)
    ua, os_, dev = r.user_agent, r.os, r.device
    out.append({"ua": line, "browser": ua.family if ua else "Other", "major": ua.major if ua else None, "os": os_.family if os_ else "Other", "osMajor": os_.major if os_ else None, "device": dev.family if dev else "Other"})
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
print()
