import { it } from 'vitest';
// tests/fixtures/verrange/make.sh 로 node-semver·Maven ComparableVersion·Gradle 9 기준을 다시 만들어 저장본과 같은지 본다
// Gradle 배포본이 있어야 돈다 (GRADLE_HOME=…/gradle-9.x): 없으면 건너뜀
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const FX = new URL('../fixtures/verrange/', import.meta.url);
const SKIP = new Set();

it.skipIf(!process.env.GRADLE_HOME)('verrange 기준을 다시 만들어도 같다', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'toolmini-verrange-'));
	execFileSync('sh', [new URL('make.sh', FX).pathname, out], { stdio: 'ignore' });
	const made = fs.readdirSync(out, { recursive: true }).filter((f) => fs.statSync(path.join(out, f)).isFile() && !SKIP.has(f)).sort();
	assert.ok(made.length > 0);
	for (const f of made) assert.equal(fs.readFileSync(path.join(out, f), 'utf8'), fs.readFileSync(new URL(f, FX), 'utf8'), f);
	fs.rmSync(out, { recursive: true, force: true });
}, 1200000);
