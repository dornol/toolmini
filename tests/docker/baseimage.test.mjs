import { it } from "vitest";
// Dockerfile FROM 읽기: tests/fixtures/baseimage/make.sh 로 공식 이미지를 지금 다시 받아 안의 배포판·런타임 버전이 태그로 읽은 것과 맞는지 (인터넷 필요)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { checkImages } from "../fixtures/baseimage/check.mjs";

const FX = new URL("../fixtures/baseimage/", import.meta.url).pathname;

it("공식 이미지 안의 /etc/os-release·런타임 버전과 태그 해석", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "toolmini-baseimage-"));
  try {
    execFileSync("sh", [FX + "make.sh", out], { stdio: "ignore" });
    checkImages(out);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}, 1800000);
