// 단위 시험용: Node 의 TextDecoder('euc-kr') 를 브라우저(WHATWG windows-949)처럼 바꾼다
import fs from 'node:fs';
// Node 의 TextDecoder('euc-kr') 는 ICU 의 EUC-KR 이라 CP949 확장 글자가 없다 (브라우저는 WHATWG windows-949 전체).
// 브라우저와 같게 시험하려고 Python cp949 코덱으로 만든 표로 euc-kr 디코더를 바꿔 끼운다
const PAIRS = new Map(Object.entries(JSON.parse(fs.readFileSync(new URL('./cp949-pairs.json', import.meta.url).pathname, 'utf8'))).map(([k, v]) => [Number(k), v]));
const NativeTD = globalThis.TextDecoder;
globalThis.TextDecoder = class extends NativeTD {
	constructor(label, opts) {
		super(label, opts);
		this.cp949 = /euc-kr|949|5601/i.test(label ?? '');
	}
	decode(b) {
		if (!this.cp949) return super.decode(b);
		let out = '';
		for (let i = 0; i < b.length; i++) {
			if (b[i] < 0x80) out += String.fromCharCode(b[i]);
			else if (i + 1 < b.length && PAIRS.has((b[i] << 8) | b[i + 1])) out += String.fromCharCode(PAIRS.get((b[i] << 8) | b[i + 1])), i++;
			else out += '\ufffd';
		}
		return out;
	}
};
