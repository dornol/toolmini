import { it } from 'vitest';
// /links 기본 목록을 실제로 요청해 본 결과 (tests/fixtures/links/results.json, check.mjs·Docker 시험 links 가 만듦)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { problems } from '../fixtures/links/problems.mjs';

const R = JSON.parse(fs.readFileSync(new URL('../fixtures/links/results.json', import.meta.url), 'utf8'));
it(`주소가 모두 살아 있고 다른 사이트로 옮겨 가지 않았다, endoflife.date 제품 이름이 모두 있고 지원 중인 버전을 고른다 (${R.checked} 확인)`, () => {
	assert.deepEqual(problems(R), []);
});
