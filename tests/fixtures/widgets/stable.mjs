// 저장본과 새로 돌린 결과를 견주기 전에 (tests/docker/widgets.test.mjs)
/**
 * 실행마다 달라지는 값만 고정한다 (나머지는 그대로 견준다. 뜻은 tests/unit/widgets.test.mjs 가 저장본으로 본다):
 * 서명 탭이 만든 토큰(OpenSSH·.ppk 키)의 iat·exp (지금 시각) → 헤더와 나머지 내용만, 풀어서 내려받은 OpenSSH 키의 checkint 두 개(난수) → 0
 */
export function stable(o) {
  const c = structuredClone(o);
  for (const k of ["jwtOpenSsh", "jwtPpk"]) {
    if (!c[k]?.token) continue;
    const [h, p, sig] = c[k].token.split(".");
    const { iat, exp, ...rest } = JSON.parse(Buffer.from(p, "base64url").toString());
    c[k].token = { header: JSON.parse(Buffer.from(h, "base64url").toString()), payload: rest, iat: typeof iat, life: exp - iat, sig: sig.length };
  }
  const key = c.sshPpk?.download?.text;
  if (typeof key === "string" && key.includes("OPENSSH PRIVATE KEY")) {
    const b = Buffer.from(key.replace(/-----[^-]+-----/g, "").replace(/\s/g, ""), "base64");
    let o = 15;
    const skip = () => (o += 4 + b.readUInt32BE(o));
    skip(), skip(), skip(); // 암호 · kdf · kdf 옵션 ("none" 이어야 checkint 가 평문)
    o += 4; // 키 개수
    skip(); // 공개 키
    b.fill(0, o + 4, o + 12); // 개인 부분 길이 다음 checkint 두 개
    c.sshPpk.download.text = b.toString("base64");
  }
  return c;
}
