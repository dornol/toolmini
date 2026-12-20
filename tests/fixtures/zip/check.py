# Python zipfile 로 zip 을 열어 testzip·항목(이름·크기·CRC·방식·날짜·UTF-8 비트·SHA-256)을 JSON 으로
import zipfile, hashlib, json, sys
out = {}
for f in sys.argv[1:]:
    name = f.rsplit('/', 1)[-1]
    try:
        with zipfile.ZipFile(f) as z:
            out[name] = {'testzip': z.testzip(), 'entries': [
                {'name': i.filename, 'size': i.file_size, 'crc': '%x' % i.CRC, 'method': i.compress_type, 'date': list(i.date_time), 'utf8': bool(i.flag_bits & 0x800),
                 'sha256': hashlib.sha256(z.read(i)).hexdigest()} for i in z.infolist()]}
    except Exception as e:
        out[name] = {'error': repr(e)}
print(json.dumps(out, ensure_ascii=False, indent=1))
