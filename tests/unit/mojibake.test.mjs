import { it } from 'vitest';
// mojibake.ts 단위 테스트. 깨진 글은 Python 코덱(utf-8·cp949·cp1252·latin-1)으로 만든 것 (../moji/cases.json)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
// Node 의 TextDecoder('euc-kr') 는 ICU 의 EUC-KR 이라 CP949 확장 글자가 없다 (브라우저는 WHATWG windows-949 전체).
// 브라우저와 같게 시험하려고 Python cp949 코덱으로 만든 표로 euc-kr 디코더를 바꿔 끼운다
const PAIRS = new Map(Object.entries(JSON.parse(fs.readFileSync(new URL('../fixtures/mojibake/cp949-pairs.json', import.meta.url).pathname, 'utf8'))).map(([k, v]) => [Number(k), v]));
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
const M = await import('../../src/lib/mojibake.ts');
const cases = JSON.parse(fs.readFileSync(new URL('../fixtures/mojibake/cases.json', import.meta.url).pathname, 'utf8'));
const t = (name, fn) => it(name, fn);

t('손실 없는 깨짐 30개는 1순위 후보가 원문과 같음 (UTF-8·EUC-KR → ISO-8859-1·Windows-1252, 두 번 깨짐)', () => {
	const ok = cases.filter((c) => !/cp949$|utf8$/.test(c.kind.split('>')[1] ?? '') || c.kind === 'double');
	let n = 0;
	for (const c of cases) {
		if (['utf8>cp949', 'cp949>utf8'].includes(c.kind)) continue;
		const r = M.repair(c.garbled);
		assert.equal(r[0]?.text, c.orig, `${c.kind}: ${c.garbled.slice(0, 20)}`);
		n++;
	}
	assert.equal(n, 30);
	assert.ok(ok.length >= 30);
	// 두 번 깨진 것은 두 단계로
	const d = M.repair(cases.find((c) => c.kind === 'double').garbled)[0];
	assert.equal(d.steps.length, 2);
	assert.match(M.explain(d.steps).title, /두 번 깨짐/);
});

t('"�" 가 섞인 손실 깨짐은 후보 대신 진단과 원인 추정', () => {
	for (const c of cases.filter((c) => ['utf8>cp949', 'cp949>utf8'].includes(c.kind))) {
		const d = M.diagnose(c.garbled);
		assert.equal(d.kind, 'replacement', c.kind);
		assert.ok(!M.repair(c.garbled).some((x) => /占/.test(x.text)), '占 쓰레기 후보 없음');
		if (c.kind === 'utf8>cp949' && c.orig === '안녕하세요') assert.match(d.detail, /UTF-8 로 쓴 글을 CP949/);
		if (c.kind === 'cp949>utf8' && c.orig === '안녕하세요') assert.match(d.detail, /CP949\(EUC-KR\)로 쓴 글을 UTF-8/);
	}
});

t('정상 글·물음표·라틴 악센트는 건드리지 않음', () => {
	for (const s of ['안녕하세요', 'Hello world', 'café résumé naïve', '日本語テキスト', 'Straße 5']) {
		assert.equal(M.repair(s).length, 0, s);
		assert.equal(M.diagnose(s).kind, 'ok', s);
	}
	assert.equal(M.diagnose('???? ?? ???').kind, 'question');
});

t('인코더: CP949·Windows-1252·Latin-1 이 Python 과 같은 바이트', () => {
	const s = '가나다 한글 English ㄱㄴ ①②';
	const py = execFileSync('python3', ['-I', '-c', 'import sys;print(sys.argv[1].encode("cp949").hex())', s]).toString().trim();
	assert.equal(Buffer.from(M.encode(s, 'cp949')).toString('hex'), py);
	assert.equal(Buffer.from(M.encode('€‚ƒ„…', 'cp1252')).toString('hex'), '8082838485');
	assert.equal(M.encode('한', 'latin1'), null);
	assert.equal(M.encode('é', 'latin1')[0], 0xe9);
	// 모든 KS X 1001 완성형 2,350자는 흔한 글자, 확장 영역(뷁 같은 것)은 드묾
	let common = 0;
	for (let c = 0xac00; c <= 0xd7a3; c++) if (M.isCommonHangul(c)) common++;
	assert.equal(common, 2350);
	assert.equal(M.isCommonHangul('뷁'.charCodeAt(0)), false);
	assert.equal(M.isCommonHangul('안'.charCodeAt(0)), true);
});

t('미리보기: 정상 글 → 깨진 모양이 Python 과 같음', () => {
	const s = '주문이 완료되었습니다';
	const py = JSON.parse(execFileSync('python3', ['-I', '-c', 'import sys,json;s=sys.argv[1];print(json.dumps([s.encode("utf-8").decode("latin-1"), s.encode("cp949").decode("latin-1"), s.encode("utf-8").decode("cp949",errors="replace")]))', s]).toString());
	assert.equal(M.corrupt(s, { wrote: 'utf-8', read: 'latin1' }), py[0]);
	assert.equal(M.corrupt(s, { wrote: 'cp949', read: 'latin1' }), py[1]);
	assert.equal(M.corrupt(s, { wrote: 'utf-8', read: 'cp949' }), py[2]);
	// Python 으로 만든 손실 깨짐 6개도 같은 모양
	for (const c of cases.filter((c) => c.kind === 'utf8>cp949')) assert.equal(M.corrupt(c.orig, { wrote: 'utf-8', read: 'cp949' }), c.garbled);
});

t('원인 설명: 조합마다 흔한 원인 (Tomcat·MySQL·엑셀·윈도 콘솔)', () => {
	assert.ok(M.explain([{ wrote: 'utf-8', read: 'cp1252' }]).causes.some((c) => /Tomcat/.test(c)));
	assert.ok(M.explain([{ wrote: 'utf-8', read: 'cp949' }]).causes.some((c) => /엑셀/.test(c)));
	assert.ok(M.explain([{ wrote: 'cp949', read: 'utf-8' }]).causes.some((c) => /EUC-KR/.test(c)));
});

t('속도: 긴 글(2만 자)도 빠르게', () => {
	const long = cases[0].garbled.repeat(2000);
	const t0 = performance.now();
	const r = M.repair(long);
	assert.ok(performance.now() - t0 < 1500, String(performance.now() - t0));
	assert.equal(r[0].text, cases[0].orig.repeat(2000));
});

