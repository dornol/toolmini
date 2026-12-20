// records.json·keys/ → /w/example.test.zone (BIND 영역 파일), /w/names.txt (dig 로 물을 이름)
import fs from 'node:fs';
const R = JSON.parse(fs.readFileSync('/fx/records.json', 'utf8'));
const keys = JSON.parse(fs.readFileSync('/fx/keys/keys.json', 'utf8'));
// 영역 파일 문자열: " 와 \ 는 \ 로, 출력 안 되는 바이트·비 ASCII 는 \DDD 로 (RFC 1035 5.1)
const zstr = (buf) => '"' + [...buf].map((b) => (b === 0x22 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 0x20 || b > 0x7e ? '\\' + String(b).padStart(3, '0') : String.fromCharCode(b))).join('') + '"';
const chunks = (s) => {
	const b = Buffer.from(s, 'utf8');
	const out = [];
	for (let i = 0; i < b.length || i === 0; i += 255) out.push(b.subarray(i, i + 255));
	return out.map(zstr).join(' ');
};
const lines = ['$TTL 300', '@ IN SOA ns.example.test. admin.example.test. 1 3600 600 86400 300', '@ IN NS ns', 'ns IN A 127.0.0.1', 'host IN A 192.0.2.10', '@ IN A 192.0.2.10', '@ IN MX 10 host'];
const names = [];
for (const r of R.txt) {
	for (const t of r.txt) lines.push(`${r.name} IN TXT ${chunks(t)}`);
	names.push(r.name);
}
for (const i of R.includes) lines.push(`${i} IN TXT "v=spf1 -all"`);
for (const k of keys) {
	lines.push(`${k.selector}._domainkey IN TXT ${chunks(k.record)}`);
	names.push(`${k.selector}._domainkey`);
}
fs.writeFileSync('/w/example.test.zone', lines.join('\n') + '\n');
fs.writeFileSync('/w/names.txt', names.join('\n') + '\n');
