// 우리가 만든 .htpasswd (해시마다 한 사용자, 한글 비밀번호 하나) → <출력>/ours.htpasswd, users.tsv (이름·비밀번호)
// node_modules/.bin/jiti gen.mjs <출력 폴더>
import fs from "node:fs";

/** [이름, 해시, 비밀번호] — 비밀번호는 시험용 합성 값 */
export const USERS = [
  ["u_bcrypt", "bcrypt", "pw-bcrypt"],
  ["u_bcrypt12", "bcrypt", "pw-bcrypt-12", 12],
  ["u_sha512", "sha512crypt", "pw-sha512"],
  ["u_sha256", "sha256crypt", "pw-sha256"],
  ["u_apr1", "apr1", "pw-apr1"],
  ["u_sha1", "sha1", "pw-sha1"],
  ["u_plain", "plain", "pw-plain"],
  ["u_hangul", "bcrypt", "비밀번호!한글"],
  ["u_colon", "sha512crypt", "a:b:c"],
];

if (process.argv[1]?.endsWith("gen.mjs")) {
  const H = await import("../../../src/lib/htpasswd.ts");
  const lines = [];
  for (const [u, a, p, cost] of USERS) lines.push(await H.makeLine(u, p, a, cost ?? 10));
  fs.writeFileSync(`${process.argv[2]}/ours.htpasswd`, lines.join("\n") + "\n");
  fs.writeFileSync(`${process.argv[2]}/users.tsv`, USERS.map(([u, a, p]) => `${u}\t${a}\t${p}`).join("\n") + "\n");
}
