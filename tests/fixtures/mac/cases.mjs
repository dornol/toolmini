// MAC 확인 사례 (합성). 표기는 netaddr 와, 링크 로컬은 Linux 커널(더미 인터페이스)과 비교
export const MACS = [
  "00:1a:2b:3c:4d:5e", "88:36:6c:aa:bb:01", "3c:22:fb:12:34:56", "ba:9f:4e:01:02:03", "02:42:ac:11:00:02",
  "fe:ff:ff:ff:ff:ff", "00:00:5e:00:01:0a", "00:00:0c:07:ac:0a", "70:b3:d5:12:34:56", "8c:1f:64:ab:cd:ef",
  "00:00:00:00:00:01", "a4:83:e7:00:00:00", "de:ad:be:ef:00:01", "10:00:00:00:00:00",
];
// 멀티캐스트·브로드캐스트 (커널 인터페이스 주소로는 못 씀 → netaddr 비교만)
export const GROUP = ["01:00:5e:00:00:fb", "33:33:00:00:00:01", "ff:ff:ff:ff:ff:ff", "01:80:c2:00:00:0e"];
// 읽기 꼴: [입력, 기대(콜론 소문자) 또는 null]
export const INPUTS = [
  ["AA-BB-CC-DD-EE-FF", "aa:bb:cc:dd:ee:ff"], ["aabb.ccdd.eeff", "aa:bb:cc:dd:ee:ff"], ["aabb-ccdd-eeff", "aa:bb:cc:dd:ee:ff"],
  ["AABBCCDDEEFF", "aa:bb:cc:dd:ee:ff"], ["a:b:c:d:e:f", "0a:0b:0c:0d:0e:0f"], ["1:0:5e:0:0:fb", "01:00:5e:00:00:fb"],
  ["aabbcc:ddeeff", "aa:bb:cc:dd:ee:ff"], ["aabbcc-ddeeff", "aa:bb:cc:dd:ee:ff"], ["  aa:bb:cc:dd:ee:ff  ", "aa:bb:cc:dd:ee:ff"],
  ["0xaabbccddeeff", "aa:bb:cc:dd:ee:ff"],
  ["aa:bb:cc:dd:ee", null], ["aa:bb-cc:dd:ee:ff", null], ["gg:bb:cc:dd:ee:ff", null], ["aa:bb:cc:dd:ee:ff:00", null], ["aabb.ccdd", null], ["", null],
];
// 제조사 찾기: 접두사를 늘려 만든 MAC (MA-S·MA-M 안쪽, IEEE 블록 경계, 등록 안 된 것)
export const VENDOR_MACS = [
  "88:36:6c:aa:bb:01", "3c:22:fb:12:34:56", "00:1a:2b:3c:4d:5e", "70:b3:d5:12:34:56", "70:b3:d5:ff:ff:ff", "8c:1f:64:ab:cd:ef",
  "8c:1f:64:00:00:00", "00:50:c2:00:00:00", "40:d8:55:12:34:56", "a4:83:e7:00:00:00", "fc:ec:da:00:00:00", "00:00:00:00:00:01",
  "02:42:ac:11:00:02", "ba:9f:4e:01:02:03", "f8:ff:c2:01:02:03", "00:0c:29:aa:bb:cc", "08:00:27:aa:bb:cc", "52:54:00:12:34:56",
  "c8:5c:e2:70:00:01", "c8:5c:e2:7f:ff:ff", "00:15:5d:01:02:03", "00:50:56:01:02:03", "b8:27:eb:01:02:03", "dc:a6:32:01:02:03", "00:e0:4c:68:00:01", "00:1b:21:01:02:03",
];
