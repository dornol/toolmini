# 시험용 주문 표 (가상 데이터). openpyxl 로 xlsx 를 쓰고, LibreOffice 로 다시 저장한 것과 CSV 를 만든다.
import csv, datetime, json, sys
from openpyxl import Workbook, load_workbook

ROWS = [
    ["주문번호", "고객명", "전화", "금액", "할인율", "주문일", "주문시각", "카드번호", "메모", "결제", "합계"],
    ["00123", "김민준", "01012345678", 12000, 0.125, datetime.date(2026, 3, 5), datetime.datetime(2026, 3, 5, 9, 30, 15), 1234567890123456789, '쉼표, 있음', True, "=D2*2"],
    ["00124", "이서연", "01098765432", 35000, 0, datetime.date(2026, 12, 31), datetime.datetime(2026, 12, 31, 23, 59, 0), 9876543210987654, '따옴표 "강조"', False, "=D3*2"],
    ["00125", "박도윤", "0212345678", 1500.5, 0.3, datetime.date(1999, 1, 1), datetime.datetime(2000, 2, 29, 0, 0, 0), 4111111111111111, "줄\n바꿈", True, "=D4*2"],
]

def make(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "주문"
    for r in ROWS:
        ws.append(r)
    for c in ws["A"][1:] + ws["C"][1:]:
        c.number_format = "@"  # 문자열로 둔 번호 (앞자리 0 유지)
    for c in ws["E"][1:]:
        c.number_format = "0.0%"
    for c in ws["F"][1:]:
        c.number_format = "yyyy-mm-dd"
    for c in ws["G"][1:]:
        c.number_format = "yyyy-mm-dd hh:mm:ss"
    s2 = wb.create_sheet("요약")
    s2.append(["항목", "값"])
    s2.append(["건수", 3])
    s2.append(["빈칸 다음", None])
    s2.append([None, "B4 만"])
    wb.save(path)

def dump(path, out):
    wb = load_workbook(path, data_only=True)
    res = {}
    for ws in wb.worksheets:
        rows = []
        for row in ws.iter_rows(values_only=True):
            vals = []
            for v in row:
                if isinstance(v, datetime.datetime):
                    v = v.isoformat(sep=" ") if (v.hour or v.minute or v.second) else v.date().isoformat()
                elif isinstance(v, datetime.date):
                    v = v.isoformat()
                vals.append(v)
            rows.append(vals)
        res[ws.title] = rows
    json.dump(res, open(out, "w"), ensure_ascii=False, indent=1)

if sys.argv[1] == "make":
    make(sys.argv[2])
else:
    dump(sys.argv[2], sys.argv[3])
