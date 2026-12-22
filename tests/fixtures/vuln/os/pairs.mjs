// 실제 설치 목록의 버전과 일부러 만든 경계 사례로 비교할 쌍을 만든다 (make.sh 가 부른다): node pairs.mjs <목록 폴더> → stdout 에 kind\ta\tb 줄
import fs from "node:fs";
const dir = process.argv[2];
const read = (f) => fs.readFileSync(`${dir}/${f}`, "utf8").split("\n");
const ver = (lines, re) => [
  ...new Set(lines.map((l) => re.exec(l)?.[1]).filter(Boolean)),
];
const deb = [
  ...ver(read("debian.txt"), /^[a-z0-9][\w.+-]* (\S+)$/),
  ...ver(read("ubuntu.txt"), /^[a-z0-9][\w.+-]* (\S+)$/),
];
const rpm = ver(read("rocky.txt"), /^\S+ (\d+:\S+)$/);
const apk = ver(read("alpine.txt"), /^\S+?-(\d[^-\s]*-r\d+) /);
// 바꿔 본 버전: 끝 숫자 하나 올림·~·+ 붙이기·epoch
const bump = (v) => v.replace(/(\d+)(?!.*\d)/, (d) => String(+d + 1));
const mutate = {
  deb: (v) => [bump(v), v + "~1", v + "+b1", `1:${v}`],
  rpm: (v) => [
    bump(v),
    v.replace(/^(\d+):/, (m, e) => `${+e + 1}:`),
    v + "~rc1",
    v + "^1",
  ],
  apk: (v) => [
    bump(v),
    v.replace(/-r(\d+)$/, (m, r) => `-r${+r + 1}`),
    v.replace(/-r/, "_rc1-r"),
    v.replace(/-r/, "_p1-r"),
  ],
};
const edge = {
  deb: [
    ["1.0~rc1", "1.0"],
    ["1.0", "1.0-0"],
    ["1.0a", "1.0+"],
    ["3.0.11-1~deb12u2", "3.0.11-1"],
    ["2:1.0", "1:9.9"],
    ["1.2.3-1ubuntu1", "1.2.3-1"],
    [
      "0.5.11+git20210903+057cd650a4ed-3build1",
      "0.5.11+git20210903+057cd650a4ed-3",
    ],
    ["1.0.0~~a", "1.0.0~"],
    ["9", "10"],
    ["1.0.01", "1.0.1"],
  ],
  rpm: [
    ["0:1.0~rc1-1", "0:1.0-1"],
    ["0:1.0^git1-1", "0:1.0-1"],
    ["0:2.28-251.el9_2.1", "0:2.28-251.el9_2"],
    ["0:1.0a-1", "0:1.0.1-1"],
    ["1:3.0.7-24.el9", "0:9.9-1"],
    ["0:5.14.0-362.8.1.el9_3", "0:5.14.0-362.24.1.el9_3"],
    ["0:1.01-1", "0:1.1-1"],
    ["0:1.0-1.el9", "0:1.0-1.el9_0"],
  ],
  apk: [
    ["1.0_rc1-r0", "1.0-r0"],
    ["1.0_p1-r0", "1.0-r0"],
    ["3.10.0-r0", "3.9.9-r5"],
    ["1.2-r0", "1.2.1-r0"],
    ["1.1.1t-r1", "1.1.1s-r9"],
    ["1.0_alpha-r0", "1.0_beta-r0"],
    ["1.2.4_git20230717-r5", "1.2.4_git20230717-r6"],
    ["2.0-r10", "2.0-r9"],
  ],
};
for (const [kind, list] of Object.entries({ deb, rpm, apk })) {
  const pairs = [...edge[kind]];
  list.forEach((v, i) => {
    pairs.push([v, list[(i * 7 + 3) % list.length]]);
    for (const m of mutate[kind](v))
      if (m !== v) pairs.push(i % 2 ? [m, v] : [v, m]);
  });
  for (const [a, b] of pairs) console.log(`${kind}\t${a}\t${b}`);
}
