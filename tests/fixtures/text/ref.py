# Python unicodedata(NFD)로 한글 음절 11172자를 조합형 자모로 나눈 뒤 호환 자모로 바꿔 /out/ref-py.tsv (음절, 자모) 에 쓴다
import unicodedata, sys
# 조합형 초성·중성·종성 → 호환 자모 (KS X 1026-1 / Unicode 표 3-?, 이름의 끝 글자로 맞춘다)
def compat(cp):
    name = unicodedata.name(chr(cp)).split(' ')[-1]  # HANGUL CHOSEONG KIYEOK → KIYEOK
    return unicodedata.lookup('HANGUL LETTER ' + name)
rows = []
for cp in range(0xAC00, 0xD7A4):
    d = unicodedata.normalize('NFD', chr(cp))
    rows.append(chr(cp) + '\t' + ''.join(compat(ord(c)) for c in d))
open('/out/ref-py.tsv', 'w', encoding='utf-8').write('\n'.join(rows) + '\n')
print('python ' + sys.version.split()[0] + ' unicodedata ' + unicodedata.unidata_version)
