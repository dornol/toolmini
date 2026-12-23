# netaddr 로 표기·EUI-64·링크 로컬, 등록부 CSV(csv 모듈) 가장 긴 접두사로 제조사 → ref-netaddr.json, ref-vendor.json
import csv, json, sys
import netaddr
from netaddr import EUI, mac_unix, mac_unix_expanded, mac_cisco, mac_bare, mac_pgsql, mac_eui48

macs, group, inputs, vendor_macs = json.load(open(sys.argv[1]))
csv_dir, out = sys.argv[2], sys.argv[3]
with_vendor = len(sys.argv) > 4 and sys.argv[4] == "vendor"
res = {"version": netaddr.__version__, "macs": {}, "inputs": {}}
for m in macs + group:
    e = EUI(m)
    r = {d.__name__: str(EUI(m, dialect=d)) for d in (mac_unix, mac_unix_expanded, mac_cisco, mac_bare, mac_pgsql, mac_eui48)}
    r["modified_eui64"] = str(e.modified_eui64())
    r["link_local"] = str(e.ipv6_link_local())
    r["words"] = list(e.words)
    r["packed_first"] = e.packed[0]
    res["macs"][m] = r
for raw, _ in inputs:
    try:
        res["inputs"][raw] = str(EUI(raw.strip(), dialect=mac_unix_expanded)) if raw.strip() else None
    except Exception as ex:
        res["inputs"][raw] = None
json.dump(res, open(out + "/ref-netaddr.json", "w"), indent=1, sort_keys=True)

if not with_vendor:
    sys.exit(0)
table = {}
for f in ("oui.csv", "mam.csv", "oui36.csv"):
    with open(f"{csv_dir}/{f}", encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            table[row["Assignment"]] = " ".join(row["Organization Name"].split())
vend = {}
for m in vendor_macs:
    h = m.replace(":", "").upper()
    vend[m] = None
    for n, reg in ((9, "MA-S"), (7, "MA-M"), (6, "MA-L")):
        if h[:n] in table:
            vend[m] = [table[h[:n]], h[:n], reg]
            break
json.dump({"count": len(table), "vendors": vend}, open(out + "/ref-vendor.json", "w"), indent=1, ensure_ascii=False, sort_keys=True)
