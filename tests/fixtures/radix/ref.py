# Python: numpy 없이 int → 진법 문자열(직접, 표준 방식), 2의 보수(& mask), 8·16·2진은 format() 으로
import json, sys
c = json.load(open(sys.argv[1]))
D = "0123456789abcdefghijklmnopqrstuvwxyz"
def to(v, b):
    if v == 0: return "0"
    s, n = "", abs(v)
    while n: n, r = divmod(n, b); s = D[r] + s
    return ("-" if v < 0 else "") + s
out = []
for x in c:
    v = int(x["dec"])
    fm = {"2": format(v, "b"), "8": format(v, "o"), "10": format(v, "d"), "16": format(v, "x")}
    to_ = {str(b): to(v, b) for b in [2, 3, 7, 8, 10, 16, 32, 36]}
    assert all(to_[k] == fm[k] for k in fm), (v, fm, to_)
    assert all(int(to_[str(b)], b) == v for b in [2, 3, 7, 8, 10, 16, 32, 36])
    tw = {}
    for n in [8, 16, 32, 64]:
        u = v & ((1 << n) - 1)
        tw[str(n)] = {"unsigned": str(u), "signed": str(u - (1 << n) if u >= 1 << (n - 1) else u), "fits": -(1 << (n - 1)) <= v <= (1 << n) - 1}
    out.append({"to": to_, "twos": tw})
json.dump(out, sys.stdout, indent=1)
print()
