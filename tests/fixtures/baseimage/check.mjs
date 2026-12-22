// make.sh 가 실제 이미지 안에서 본 배포판·런타임 버전과 baseimage.ts 가 태그로 읽은 것이 맞는지.
// 저장한 자료(단위 테스트)와 지금 다시 받은 자료(tests/docker/baseimage.test.mjs)에 똑같이 쓴다
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { baseImages } from "../../../src/lib/baseimage.ts";

const OS_ID = {
  debian: "debian",
  ubuntu: "ubuntu",
  alpine: "alpine",
  rocky: "rocky",
  amzn: "amazonlinux",
};

/** "openjdk version 1.8.0_432" → [8, 0, 432], "v20.20.2" → [20, 20, 2] */
function nums(s) {
  const m = /(\d+(?:\.\d+)+(?:_\d+)?)/.exec(s);
  if (!m) return null;
  let n = m[1].split(/[._]/).map(Number);
  if (n[0] === 1 && n[1] === 8) n = n.slice(1);
  return n;
}

export function checkImages(dir) {
  const list = JSON.parse(
    fs.readFileSync(path.join(dir, "images.json"), "utf8"),
  );
  assert.ok(list.length >= 20);
  let products = 0;
  for (const e of list) {
    const [b] = baseImages(`FROM ${e.image}`);
    const [id, vid] = e.os.split("|");
    // 배포판: 태그에 적혀 있으면 이미지 안과 같아야 한다 (Alpine 은 3.20 ↔ 3.20.3, 판 없는 -alpine 은 판을 모름)
    assert.ok(b.os, `${e.image}: 배포판을 못 읽음`);
    assert.equal(b.os.name, OS_ID[id], e.image);
    if (b.os.version)
      assert.ok(
        vid === b.os.version || vid.startsWith(b.os.version + "."),
        `${e.image}: ${b.os.version} ≠ ${vid}`,
      );
    else assert.match(e.image, /-alpine$/);
    // 제품 버전: 태그의 버전이 실제 버전의 앞자리와 같다
    if (e.version) {
      products++;
      assert.ok(b.product, `${e.image}: 제품을 못 읽음`);
      const want = nums(e.version);
      const got = b.product.version.split(".").map(Number);
      assert.deepEqual(
        want.slice(0, got.length),
        got,
        `${e.image}: ${b.product.version} ≠ ${e.version}`,
      );
      // 계열만 적힌 태그(21, 3.12, 20)는 실제로 그보다 자세한 버전이 들어 있다
      assert.equal(
        b.product.series,
        got.length < want.length &&
          got.length < (b.product.id === "postgresql" ? 2 : 3),
        e.image,
      );
    } else assert.equal(b.product, undefined, e.image);
  }
  assert.ok(products >= 14);
  // openjdk 정식 판 태그는 지워졌다
  const oj = fs
    .readFileSync(path.join(dir, "openjdk.txt"), "utf8")
    .trim()
    .split("\n");
  assert.ok(
    oj.length >= 5 && oj.every((l) => l.endsWith(" missing")),
    oj.join(", "),
  );
}
