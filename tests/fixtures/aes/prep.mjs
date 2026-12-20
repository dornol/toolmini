// cases.json → /w/raw.tsv(id mode key iv aad padding pt, 모두 hex), /w/pt/<id>.bin, /w/pw/<id>.txt, 그리고 CryptoJS 결과(/w/ref-cryptojs.json)
import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync('/fx/cases.json', 'utf8'));
const hex = (s) => Buffer.from(s ?? '', 'utf8').toString('hex');
const pt = (x) => (x.ptHex !== undefined ? x.ptHex : hex(x.pt));
fs.mkdirSync('/w/pt', { recursive: true });
fs.mkdirSync('/w/pw', { recursive: true });
fs.writeFileSync('/w/raw.tsv', c.raw.map((r) => [r.id, r.mode, r.key, r.iv || '-', hex(r.aad) || '-', r.padding === false ? 0 : 1, pt(r) || '-'].join('\t')).join('\n') + '\n');
for (const o of c.openssl) {
	fs.writeFileSync(`/w/pt/${o.id}.bin`, Buffer.from(pt(o), 'hex'));
	fs.writeFileSync(`/w/pw/${o.id}.txt`, o.password);
}
fs.writeFileSync('/w/ossl.tsv', c.openssl.map((o) => [o.id, o.mode, o.bits, o.kdf, o.iter, o.salt].join('\t')).join('\n') + '\n');
if (process.argv[2] === 'cryptojs') {
	const CryptoJS = (await import('/cjs/node_modules/crypto-js/index.js')).default;
	const out = {};
	for (const x of c.cryptojs) {
		if (x.password) out[x.id] = CryptoJS.AES.encrypt(x.pt, x.password).toString();
		else out[x.id] = CryptoJS.AES.encrypt(x.pt, CryptoJS.enc.Hex.parse(x.key), { iv: CryptoJS.enc.Hex.parse(x.iv) }).toString();
	}
	fs.writeFileSync('/out/ref-cryptojs.json', JSON.stringify(out, null, 1) + '\n');
	console.log('crypto-js ' + JSON.parse(fs.readFileSync('/cjs/node_modules/crypto-js/package.json', 'utf8')).version);
}
