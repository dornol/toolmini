# /g/data.csv 를 Python csv 로 읽어 /out/csv.json 에, 사업자등록번호(biz_no) 를 python-stdnum kr.brn 으로 확인해 /out/bizno.json 에
import csv, json, importlib.metadata
from stdnum.kr import brn
rows = list(csv.reader(open('/g/data.csv', encoding='utf-8', newline='')))
json.dump(rows, open('/out/csv.json', 'w'), ensure_ascii=False)
i = rows[0].index('biz_no')
json.dump({r[i]: brn.is_valid(r[i]) for r in rows[1:]}, open('/out/bizno.json', 'w'), indent=0)
print('python-stdnum', importlib.metadata.version('python-stdnum'))
