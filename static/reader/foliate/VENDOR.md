# foliate-js (가져온 사본)

- 출처: https://github.com/johnfactotum/foliate-js
- 커밋: `78914aef4466eb960965702401634c2cb348e9b1` (2026-05-01, "Use original hrefs for external links and add isExternal in fb2.js (#129)")
- 라이선스: MIT (`LICENSE`). 함께 든 `vendor/zip.js` 는 @zip.js/zip.js 2.8.22 (BSD-3-Clause, `vendor/LICENSE-zip.js.txt`),
  `vendor/fflate.js` 는 fflate 0.8.2 (MIT, `vendor/LICENSE-fflate.txt`) 를 foliate-js 가 rollup 으로 묶은 것.
- 고치지 않고 그대로 복사했다. 라이브러리 스스로 "안정적이지 않고 API 가 언제든 바뀐다" 고 밝혀서 npm 대신 커밋을 고정해 둔다.
- 뺀 파일: `pdf.js`·`vendor/pdfjs/` (PDF, 실험 기능), `tts.js` (읽어 주기), `ui/`·`reader.*` (예제 화면),
  `opds.js`·`dict.js`·`footnotes.js`·`quote-image.js`·`uri-template.js`. `view.js` 는 이 중 `pdf.js`·`tts.js` 를
  그 기능을 쓸 때만 동적으로 부르므로 없어도 나머지는 동작한다 (PDF 는 `../reader.js` 가 먼저 거른다).
- 올릴 때: 같은 목록을 새 커밋에서 복사하고 이 파일의 커밋을 바꾼 뒤 `tests/unit/reader.test.mjs` 를 돌린다
  (책 속 스크립트가 CSP 로 막히는지 실제 Chrome 으로 확인).
