# cmark-gfm 의 test/spec.txt 에서 예제를 뽑고, 각 예제를 cmark-gfm 으로 그려 spec-examples.json 에
# python3 extract.py spec.txt 출력.json   (cmark-gfm 이 PATH 에 있어야 함)
import json, re, subprocess, sys

src = open(sys.argv[1], encoding='utf-8').read()
out, section, n = [], '', 0
lines = src.split('\n')
i = 0
FENCE = '`' * 32
while i < len(lines):
    l = lines[i]
    m = re.match(r'^#{1,6} (.*)', l)
    if m and not l.startswith('#'*7): section = m.group(1).strip()
    if l.startswith(FENCE + ' example'):
        ext = l[len(FENCE + ' example'):].strip()
        md, html, cur = [], [], None
        cur = md; i += 1
        while not lines[i].startswith(FENCE):
            if lines[i] == '.': cur = html
            else: cur.append(lines[i])
            i += 1
        n += 1
        text = '\n'.join(md).replace('→', '\t') + '\n'
        want = '\n'.join(html).replace('→', '\t') + ('\n' if html else '')
        args = ['cmark-gfm', '--unsafe', '-e', 'table', '-e', 'strikethrough', '-e', 'autolink', '-e', 'tasklist']
        got = subprocess.run(args, input=text.encode(), capture_output=True).stdout.decode()
        out.append({'n': n, 'section': section, 'ext': ext, 'md': text, 'spec': want, 'cmark': got})
    i += 1
json.dump(out, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(n, 'examples', sum(e['spec'] == e['cmark'] for e in out), 'same as spec')
