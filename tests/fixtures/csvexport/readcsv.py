# 우리가 내보낸 CSV 를 Python csv 모듈로 읽는다: readcsv.py <csv 폴더> <출력 json>
import csv, json, os, sys
DELIM = {'comma': ',', 'tab': '\t', 'semicolon': ';'}
out = {}
for f in sorted(os.listdir(sys.argv[1])):
    n = f[:-4]
    with open(os.path.join(sys.argv[1], f), newline='', encoding='utf-8') as fh:
        out[n] = list(csv.reader(fh, delimiter=DELIM[n.split('-')[0]], strict=True))
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, indent=1)
open(sys.argv[2], 'a').write('\n')
