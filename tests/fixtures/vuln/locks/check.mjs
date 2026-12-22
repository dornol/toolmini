// make.sh 가 실제 도구로 만든 lock 파일을 도구가 읽는지 본다 (단위 시험은 저장본으로, Docker 시험 vuln-locks 는 새로 만든 것으로).
// 곁딸린 패키지(certifi·guzzlehttp/psr7 …)의 버전은 만들 때마다 바뀔 수 있어 고정한 것만 버전까지 본다
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as V from "../../../../src/lib/vuln.ts";
import { detect } from "../../../../src/lib/detect.ts";

// 파일 → [종류, 생태계, 꼭 있어야 하는 이름@버전 (프로젝트에 고정한 것), 적어도 이만큼]
export const EXPECT = {
  "poetry.lock": [
    "poetry",
    "PyPI",
    ["requests@2.25.0", "jinja2@2.11.2", "pyyaml@5.3.1"],
    8,
  ],
  "uv.lock": [
    "uv",
    "PyPI",
    ["requests@2.25.0", "jinja2@2.11.2", "pyyaml@5.3.1"],
    8,
  ],
  "Pipfile.lock": [
    "pipfile",
    "PyPI",
    ["requests@2.25.0", "jinja2@2.11.2", "pyyaml@5.3.1"],
    8,
  ],
  "composer.lock": [
    "composer",
    "Packagist",
    [
      "symfony/http-foundation@5.4.0",
      "guzzlehttp/guzzle@7.4.0",
      "phpunit/php-timer@5.0.3",
    ],
    10,
  ],
  "Gemfile.lock": [
    "gemfile",
    "RubyGems",
    ["rack@2.2.3", "nokogiri@1.13.9", "rails-html-sanitizer@1.4.3"],
    6,
  ],
  "packages.lock.json": [
    "nuget",
    "NuGet",
    ["Newtonsoft.Json@12.0.1", "System.Text.Encodings.Web@4.5.0"],
    3,
  ],
};

export function checkLocksDir(dir) {
  for (const [f, [kind, eco, must, min]] of Object.entries(EXPECT)) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const p = V.parseInput(text);
    assert.equal(p.kind, kind, f);
    assert.deepEqual(p.errors, [], f);
    const got = p.targets.map((t) => `${t.pkgs[0].name}@${t.version}`);
    for (const m of must)
      assert.ok(got.includes(m), `${f}: ${m} 없음 (${got.join(", ")})`);
    assert.ok(got.length >= min, `${f}: ${got.length}개`);
    assert.ok(
      p.targets.every(
        (t) => t.pkgs[0].ecosystem === eco && /^\d/.test(t.version),
      ),
      f,
    );
    assert.ok(
      !got.some((g) => g.startsWith("sample-app@")),
      `${f}: 내 프로젝트는 빼야`,
    );
    assert.equal(detect(text)[0]?.slug, "vuln", `${f}: 홈 추천`);
  }
}
