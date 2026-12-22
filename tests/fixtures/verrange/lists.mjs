// make.sh 가 쓰는 입력 파일: gen.mjs 의 버전·범위 목록을 폴더(인자)에 적는다
import fs from "node:fs";
import * as g from "./gen.mjs";
const d = process.argv[2];
fs.writeFileSync(`${d}/npm.json`, JSON.stringify({ versions: g.NPM_VERSIONS, ranges: [...g.NPM_RANGES, ...g.NPM_BAD_RANGES] }));
fs.writeFileSync(`${d}/mvn-versions.txt`, g.MAVEN_VERSIONS.join("\n") + "\n");
fs.writeFileSync(`${d}/mvn-ranges.txt`, [...g.MAVEN_RANGES, ...g.MAVEN_BAD_RANGES].join("\n") + "\n");
fs.mkdirSync(`${d}/g`, { recursive: true });
fs.writeFileSync(`${d}/g/versions.txt`, g.GRADLE_VERSIONS.join("\n") + "\n");
fs.writeFileSync(`${d}/g/selectors.txt`, g.GRADLE_SELECTORS.join("\n") + "\n");
