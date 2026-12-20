# LibreOffice 가 CSV 를 열어 저장한 xlsx 의 셀 값(계산값)과 타입: readxlsx.py <xlsx 폴더> <출력 json>
import json, os, sys, datetime
from openpyxl import load_workbook
out = {}
for f in sorted(os.listdir(sys.argv[1])):
    ws = load_workbook(os.path.join(sys.argv[1], f), data_only=True).worksheets[0]
    rows = []
    for r in ws.iter_rows():
        row = []
        for c in r:
            v = c.value
            if isinstance(v, (datetime.datetime, datetime.date, datetime.time)): v = {'date': v.isoformat()}
            row.append(v)
        while row and row[-1] is None: row.pop()
        rows.append(row)
    out[f[:-5]] = rows
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False, indent=1)
open(sys.argv[2], 'a').write('\n')
