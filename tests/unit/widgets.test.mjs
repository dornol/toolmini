import { it } from 'vitest';
// 큰 입력칸(BigText)과 이모지 격자를 Chromium·Firefox·WebKit 에서 실제 키보드 붙여 넣기·끌어 놓기·화살표로 (tests/fixtures/widgets/make.sh, Docker 시험 widgets)
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BIG_LEN = 168898; // page.mjs 의 1만 2천 줄 XML
const SUMMARY = '큰 입력 · 164.9KB · 12,002줄';
const read = (b) => JSON.parse(fs.readFileSync(`tests/fixtures/widgets/widgets-${b}.json`, 'utf8'));
const hidden = (start, len = BIG_LEN, end = '"/>\n</r>') => ({ len, start, end, textarea: false, summary: SUMMARY });

for (const b of ['chromium', 'firefox', 'webkit'])
	it(`${b}: 큰 입력칸 붙여 넣기·끌어 놓기·비우기·고치기, 이모지 격자 키`, () => {
		const o = read(b);
		assert.equal(o.failedAt, undefined, `${o.failedAt}: ${o.failure}`);
		assert.deepEqual(o.errors, []);
		// 실제 Ctrl+V (isTrusted). 작은 글은 막지 않아 브라우저가 커서 자리에 넣는다
		assert.deepEqual(o.smallPaste, { prevented: false, trusted: true });
		assert.equal(o.smallPasteValue, '<a/><b/>');
		// 큰 글은 막고 고른 곳(4~5)만 바꾼다: 앞 HEAD·뒤 TAIL 은 남음, 입력칸은 감추고 요약
		assert.deepEqual(o.bigPaste, { prevented: true, trusted: true });
		assert.equal(o.splicedRight, true);
		assert.deepEqual(o.splice, hidden('HEAD<r>\n<i n', BIG_LEN + 8, '</r>TAIL'));
		assert.equal(o.pasteFast, true);
		// 요약 칸에 초점을 두고 붙여 넣기 → 통째로 바뀜 (Firefox 는 문서에서 받아야 했다)
		assert.equal(o.summaryFocusable, true);
		assert.deepEqual(o.summaryPaste0, { prevented: true, trusted: true });
		assert.deepEqual(o.summaryPaste, hidden('<r>\n<i n="0"'));
		assert.equal(o.summaryPasteStats, '잘 짜인 XML · 요소 12001개');
		assert.deepEqual(o.cleared, { len: 0, start: '', end: '', textarea: true, summary: null });
		// 파일 끌기만 dragover 를 막아 놓을 수 있게, 글자 끌기는 브라우저에 맡김. 입력칸·요약 칸 어디에 놓아도 파일 내용으로
		assert.deepEqual([o.dragoverFiles, o.dragoverText, o.dropPrevented, o.summaryDropPrevented], [true, false, true, true]);
		assert.deepEqual(o.dropped, hidden('<f>\n<i n="0"', BIG_LEN, '"/>\n</f>'));
		assert.deepEqual(o.summaryDropped, hidden('<r>\n<i n="0"'));
		// 고치기 → 입력칸에 보임, 작아지면 풀리고 다시 커지면 다시 요약
		assert.deepEqual(o.forced, { ...hidden('<r>\n<i n="0"'), textarea: true, summary: null });
		assert.deepEqual(o.shrunk, { len: 8, start: '<small/>', end: '<small/>', textarea: true, summary: null });
		assert.deepEqual(o.bigAgain, hidden('<r>\n<i n="0"'));
		// /diff (onvalue 로 받는 쪽): 왼쪽 전체를 골라 붙여 넣기 → 요약, 오른쪽과 한 줄 차이
		assert.deepEqual(o.diffPaste, { prevented: true, trusted: true });
		assert.deepEqual(o.diffLeft, hidden('<r>\n<i n="0"'));
		assert.equal(o.diffStat, '+1');
		// 이모지 격자: Tab 은 한 곳, → ← ↓ ↑ 는 한 칸·한 줄, End·Home, 끝에서는 멈춤, 나갔다 들어오면 마지막 자리, Enter 로 고름
		// 처음에는 앞 240개만 그린다 (2천 개를 한 번에 그리면 느린 CI 의 Firefox 에서 글자 칠 때 5초를 넘겼다)
		assert.equal(o.emojiTotal, 240);
		// 2만 글자 넘는 문서: 50ms 뒤엔 아직 예전 미리보기, 0.6초 뒤엔 새 글. 짧은 글은 바로. 저장은 늘 마지막 글
		assert.deepEqual(o.mdDelay, { chars: o.mdDelay.chars, shortNow: true, longNow: false, longLater: true, beforeSave: false, saved: { last: true, stale: false } });
		assert.ok(o.mdDelay.chars > 20000);
		assert.deepEqual(o.emojiMore, { label: '더 보기 (1,683개 남음)', after: 720, label2: '더 보기 (1,203개 남음)', clicks: 4, all: 1923, gone: 0, reset: 240 });
		assert.equal(o.emojiTabStops, 1);
		const p = o.emojiPerRow;
		const last = o.emojiTotal - 1;
		assert.ok(p >= 10, `${p}`);
		assert.deepEqual(o.emojiMoves, [1, 2, 1, 1 + p, 1 + 2 * p, 1 + p, p, p - 1, p - 2, last, last, last, 0, 0]);
		assert.equal(o.emojiLeft, -1);
		assert.equal(o.emojiBack, true);
		assert.deepEqual(o.emojiPicked, { label: '활짝 웃는 얼굴', shown: '😀', name: '활짝 웃는 얼굴' });
	});

it('세 브라우저가 한 줄의 이모지 칸 수까지 같다 (같은 창 크기 1280)', () => {
	assert.equal(new Set(['chromium', 'firefox', 'webkit'].map((b) => read(b).emojiPerRow)).size, 1);
});
