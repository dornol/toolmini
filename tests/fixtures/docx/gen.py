# docx 도구 고정 자료: 가상의 회의록. python-docx 로 만든다 (병합 칸·머리글·바닥글·목록·링크·그림·각주 없음)
import sys, struct, zlib
from docx import Document
from docx.shared import Pt
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

def png(path, w=4, h=3):
    raw = b''.join(b'\x00' + bytes([200, 80, 40]) * w for _ in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    open(path, 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))

def link(par, url, text):
    rid = par.part.relate_to(url, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True)
    h = OxmlElement('w:hyperlink'); h.set(qn('r:id'), rid)
    r = OxmlElement('w:r'); t = OxmlElement('w:t'); t.text = text; r.append(t); h.append(r); par._p.append(h)

d = Document()
d.core_properties.title = '주간 회의록'
d.core_properties.author = '가상 작성자'
d.core_properties.subject = '시험 문서'
d.core_properties.keywords = '회의, 시험'
sec = d.sections[0]
sec.header.paragraphs[0].text = '사내 문서 · 머리글'
sec.footer.paragraphs[0].text = '바닥글 1쪽'

d.add_heading('주간 회의록', level=1)
p = d.add_paragraph('일시: 2026-03-05 (목) ')
r = p.add_run('굵게'); r.bold = True
p.add_run(' 와 ')
r = p.add_run('기울임'); r.italic = True
p.add_run(' 과 H')
r = p.add_run('2'); r.font.subscript = True
p.add_run('O, x')
r = p.add_run('2'); r.font.superscript = True
d.add_heading('안건', level=2)
d.add_paragraph('배포 일정 확인', style='List Bullet')
d.add_paragraph('장애 회고', style='List Bullet')
d.add_paragraph('첫째 할 일', style='List Number')
d.add_paragraph('둘째 할 일', style='List Number')
p = d.add_paragraph('가운데 줄'); p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p = d.add_paragraph('줄 바꿈 앞'); p.add_run().add_break(); p.add_run('줄 바꿈 뒤\t탭 뒤')
p = d.add_paragraph('자세한 내용은 '); link(p, 'https://example.com/wiki', '위키 문서'); p.add_run(' 참고')

d.add_heading('담당 표', level=2)
t = d.add_table(rows=4, cols=3); t.style = 'Table Grid'
for i, h in enumerate(['구분', '담당', '비고']): t.cell(0, i).text = h
t.cell(1, 0).text = '백엔드'; t.cell(1, 1).text = '김민준'; t.cell(1, 2).text = '쉼표, "따옴표"'
t.cell(2, 1).text = '이서연'; t.cell(2, 2).text = '두 줄\n둘째 줄'
t.cell(1, 0).merge(t.cell(2, 0))  # 세로 병합
a = t.cell(3, 0).merge(t.cell(3, 2)); a.text = '합계 2명'  # 가로 병합
tr = t.rows[0]._tr.get_or_add_trPr(); h = OxmlElement('w:tblHeader'); tr.append(h)

png('/tmp/dot.png')
d.add_paragraph('그림:')
d.add_picture('/tmp/dot.png')
d.add_paragraph('끝.')
d.save(sys.argv[1])
