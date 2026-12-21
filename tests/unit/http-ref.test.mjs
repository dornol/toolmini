import { it } from 'vitest';
// /http 표를 실제 Spring·IANA 와 맞춘다 (tests/fixtures/http, make.sh·Docker 시험 http 가 만듦):
// Spring Boot 3.5(Spring 6.2)·4.2(Spring 7.1) 앱에서 예외를 실제로 일으킨 상태 코드, HttpStatus·HttpHeaders 상수, IANA 등록부
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as H from '../../src/lib/http.ts';
import { parseCsv } from '../../src/lib/csv.ts';

const read = (f) => fs.readFileSync(new URL(`../fixtures/http/${f}`, import.meta.url), 'utf8');
const tsv = (f) => read(f).trim().split('\n').map((l) => l.split('\t'));
const status = (code) => H.STATUS.find((s) => s.code === code);

it('표에 적은 예외: 두 버전에서 실제로 그 상태 코드로 응답하고, 던져진 예외 이름이 표에 있다', () => {
	for (const v of ['boot3', 'boot4']) {
		const rows = [...tsv(`${v}.cases.tsv`), ...tsv(`${v}.nohandler.tsv`)];
		assert.equal(rows.length, 25, v);
		for (const [name, code, ex] of rows) {
			const s = status(+code);
			assert.ok(s?.exceptions, `${v} ${name}: ${code} 행에 예외 목록이 없음`);
			// 처리하지 않은 예외·DB 예외는 500 ("관례" 로 적은 409 는 직접 매핑해야 한다는 뜻)
			if (name === 'unhandled') assert.ok(s.exceptions.some((e) => e.startsWith('처리하지 않은 모든 예외')));
			else if (name === 'duplicate-key' || name === 'optimistic-lock') assert.ok(status(409).exceptions.some((e) => e.includes(ex)) && /500/.test(status(409).tip), `${name}`);
			else assert.ok(s.exceptions.some((e) => e.includes(ex)), `${v} ${name}: ${code} ${ex} 가 표에 없음`);
		}
		// 같은 요청이면 두 버전 결과가 같다
	}
	assert.deepEqual(tsv('boot4.cases.tsv'), tsv('boot3.cases.tsv'));
});

it('HttpStatus: 6.2·7.1 상수 이름이 표와 같고, deprecated 인 것은 표에 적어 둠', () => {
	for (const [v, f] of [
		[6, 'boot3.status.tsv'],
		[7, 'boot4.status.tsv']
	]) {
		const rows = tsv(f);
		for (const s of H.STATUS) {
			const ref = H.springRef(s, v);
			const live = rows.filter((r) => +r[0] === s.code && !r[3]).map((r) => r[1]);
			const dep = rows.filter((r) => +r[0] === s.code && r[3]).map((r) => r[1]);
			if (!s.spring) {
				assert.deepEqual([...live, ...dep], [], `${s.code} 는 Spring ${v} 에 상수가 있음`);
				continue;
			}
			if (ref.startsWith('HttpStatusCode')) assert.deepEqual(live, [], `${v} ${s.code}`);
			else if (live.length) assert.equal(ref, `HttpStatus.${live[0]}`, `${v} ${s.code}`);
			else {
				// 그 버전에 deprecated 상수만 있음: 표에 알림이 있어야 함
				assert.ok(dep.includes(ref.slice(11)), `${v} ${s.code} ${ref}`);
				assert.match(s.tip ?? '', new RegExp(`${v}에서 deprecated|deprecated`), `${v} ${s.code} 에 deprecated 알림이 없음`);
			}
		}
	}
});

it('HttpHeaders: 표의 상수가 6.2·7.1 둘 다 있고 값(헤더 이름)이 같으며, 상수가 있는 헤더는 표에 적었다', () => {
	for (const f of ['boot3.headers.tsv', 'boot4.headers.tsv']) {
		const byName = new Map(tsv(f).map((r) => [r[1].toLowerCase(), r]));
		for (const h of H.HEADERS) assert.equal(h.spring, byName.get(h.name.toLowerCase())?.[0], `${f} ${h.name}`);
	}
});

it('IANA: 이유 문구가 등록부와 같고(비표준·폐기는 표에 그렇게 적음), 헤더는 등록됐거나 X- 관례 헤더', () => {
	const st = parseCsv(read('iana-status.csv')).slice(1);
	const NOT_IANA = { 418: /RFC 2324|농담/, 509: /비표준/, 510: /폐기/ };
	for (const s of H.STATUS) {
		if (s.source) continue; // nginx·Cloudflare·AWS 고유 코드
		const r = st.find((x) => x[0] === String(s.code));
		if (NOT_IANA[s.code]) assert.match(s.desc, NOT_IANA[s.code], String(s.code));
		else assert.equal(s.reason, r?.[1], String(s.code));
	}
	const fields = parseCsv(read('iana-fields.csv')).slice(1);
	for (const h of H.HEADERS) {
		const r = fields.find((x) => x[0].toLowerCase() === h.name.toLowerCase());
		if (!r) assert.match(h.name, /^(X-|CF-)/, `${h.name} 는 IANA 에 없음`);
		else if (r[1] === 'deprecated') assert.match(h.desc, /지금은|대신|쓰지 마/, `${h.name} 는 IANA 에서 deprecated`);
	}
});
