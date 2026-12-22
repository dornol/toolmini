// 운영체제 패키지 판정: 버전 비교가 실제 배포판(dpkg·rpm·apk)과 같은지, 실제 설치 목록을 남김없이 읽는지 (단위 시험은 저장본으로, Docker 시험은 새로 받은 것으로)
import assert from "node:assert/strict";
import fs from "node:fs";
import * as O from "../../../../src/lib/vuln-os.ts";
import * as V from "../../../../src/lib/vuln.ts";
import { detect } from "../../../../src/lib/detect.ts";

/** 저장한 목록·정답이 어느 폴더에 있든 같은 판정 (Docker 시험이 새로 받은 폴더로도 부른다) */
export function checkOsDir(dir) {
  const r = (f) => fs.readFileSync(dir + "/" + f, "utf8");
  const cmp = JSON.parse(r("compare.json"));
  const fn = { deb: O.compareDeb, rpm: O.compareRpm, apk: O.compareApk };
  for (const [k, rows] of Object.entries(cmp)) {
    assert.ok(rows.length >= 50, `${k}: ${rows.length}쌍`);
    const bad = rows
      .filter(([a, b, want]) => fn[k](a, b) !== want)
      .map(
        ([a, b, want]) => `${a} ? ${b}: 배포판 ${want}, 우리 ${fn[k](a, b)}`,
      );
    assert.deepEqual(bad, [], k);
  }
  // 목록: 패키지 줄은 모두 읽고(못 읽는 줄 없음), 배포판을 알아본다
  const want = {
    "debian.txt": ["Debian:12", "Debian 12", 0],
    "debian-l.txt": ["Debian:12", "Debian 12", 1],
    "ubuntu.txt": ["Ubuntu:22.04:LTS", "Ubuntu 22.04 LTS", 0],
    "alpine.txt": ["Alpine:v3.19", "Alpine 3.19", 0],
    "alpine-v.txt": ["Alpine:v3.19", "Alpine 3.19", 1],
    "rocky.txt": ["Rocky Linux:9", "Rocky Linux 9", 0],
    "rocky-qa.txt": ["Rocky Linux:9", "Rocky Linux 9", 1],
  };
  for (const [f, [eco, label, notes]] of Object.entries(want)) {
    const text = r(f);
    const p = V.parseInput(text);
    assert.equal(p.kind, "os", f);
    assert.equal(p.os.eco, eco, f);
    assert.equal(p.os.label, label, f);
    assert.deepEqual(p.errors, [], f);
    assert.equal(p.notes.length, notes, `${f}: ${p.notes}`);
    // 패키지 줄 수 = 배포판 줄 + 읽은 패키지 (dpkg -l 은 설치된 ii 줄만, rpm 은 gpg-pubkey 빼고)
    const pkgLines = text
      .split("\n")
      .filter(
        (l) =>
          l.trim() &&
          !/^[A-Z][A-Z0-9_]*=/.test(l) &&
          !/^(Desired=|\| Status=|\|\/ Err|\|\|\/ Name|\+\+\+-)/.test(l) &&
          !/^gpg-pubkey/.test(l),
      );
    // apk list 는 바이너리마다 한 줄이라 같은 소스({busybox})가 여러 번 → 한 번
    const want =
      f === "debian-l.txt"
        ? pkgLines.filter((l) => /^(ii|hi) /.test(l)).length
        : f === "alpine.txt"
          ? new Set(
              pkgLines.map((l) =>
                /^\S+?-(\d[^-\s]*-r\d+) \S+ \{([^}]+)\}/
                  .exec(l)
                  .slice(1)
                  .join("@"),
              ),
            ).size
          : pkgLines.length;
    assert.equal(
      p.targets.length - 1,
      want,
      `${f}: 패키지 ${p.targets.length - 1} / 줄 ${want}`,
    );
    assert.equal(p.targets[0].os, true);
    assert.equal(
      p.targets.slice(1).every((t) => t.pkgs[0].ecosystem === eco && !t.os),
      true,
      f,
    );
    // 홈 추천도 취약점 검사가 첫째
    assert.equal(detect(text)[0].slug, "vuln", f);
  }
  // 바이너리 이름(dpkg -l)·소스 이름(dpkg-query)이 다르게 나오는 패키지: libc6 는 소스 glibc
  const src = V.parseInput(r("debian.txt")).targets.map((t) => t.label);
  const bin = V.parseInput(r("debian-l.txt")).targets.map((t) => t.label);
  assert.ok(src.includes("glibc") && !src.includes("libc6"));
  assert.ok(bin.includes("libc6") && !bin.includes("glibc"));
  // rpm --qf 는 epoch 가 있고(0: 은 뗌), rpm -qa 는 없다
  const rq = V.parseInput(r("rocky.txt")).targets;
  assert.ok(
    rq.some((t) => /^\d+:/.test(t.version)) &&
      !rq.some((t) => t.version.startsWith("0:")),
  );
}
