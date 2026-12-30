import type { Component } from 'svelte';
import ShieldCheck from '@lucide/svelte/icons/shield-check';
import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
import RectangleEllipsis from '@lucide/svelte/icons/rectangle-ellipsis';
import KeyRound from '@lucide/svelte/icons/key-round';
import Hash from '@lucide/svelte/icons/hash';
import TimerReset from '@lucide/svelte/icons/timer-reset';
import Lock from '@lucide/svelte/icons/lock';
import LockKeyhole from '@lucide/svelte/icons/lock-keyhole';
import FileBadge from '@lucide/svelte/icons/file-badge';
import KeySquare from '@lucide/svelte/icons/key-square';
import Ticket from '@lucide/svelte/icons/ticket';
import FileCode from '@lucide/svelte/icons/file-code';
import FileCog from '@lucide/svelte/icons/file-cog';
import Database from '@lucide/svelte/icons/database';
import DatabaseZap from '@lucide/svelte/icons/database-zap';
import Languages from '@lucide/svelte/icons/languages';
import ListTree from '@lucide/svelte/icons/list-tree';
import TableProperties from '@lucide/svelte/icons/table-properties';
import SquareTerminal from '@lucide/svelte/icons/square-terminal';
import Link from '@lucide/svelte/icons/link';
import IdCard from '@lucide/svelte/icons/id-card';
import Clock3 from '@lucide/svelte/icons/clock-3';
import CalendarClock from '@lucide/svelte/icons/calendar-clock';
import Binary from '@lucide/svelte/icons/binary';
import Boxes from '@lucide/svelte/icons/boxes';
import Braces from '@lucide/svelte/icons/braces';
import Regex from '@lucide/svelte/icons/regex';
import CaseSensitive from '@lucide/svelte/icons/case-sensitive';
import Diff from '@lucide/svelte/icons/diff';
import QrCode from '@lucide/svelte/icons/qr-code';
import FileText from '@lucide/svelte/icons/file-text';
import Crop from '@lucide/svelte/icons/crop';
import ImagePlus from '@lucide/svelte/icons/image-plus';
import Palette from '@lucide/svelte/icons/palette';
import Globe from '@lucide/svelte/icons/globe';
import Smile from '@lucide/svelte/icons/smile';
import Network from '@lucide/svelte/icons/network';
import Server from '@lucide/svelte/icons/server';
import Container from '@lucide/svelte/icons/container';
import Keyboard from '@lucide/svelte/icons/keyboard';
import Bookmark from '@lucide/svelte/icons/bookmark';
import TrendingUp from '@lucide/svelte/icons/trending-up';
import Bug from '@lucide/svelte/icons/bug';
import ScanText from '@lucide/svelte/icons/scan-text';
import FileSearch from '@lucide/svelte/icons/file-search';
import Waypoints from '@lucide/svelte/icons/waypoints';
import Route from '@lucide/svelte/icons/route';
import Split from '@lucide/svelte/icons/split';
import Signpost from '@lucide/svelte/icons/signpost';
import Milestone from '@lucide/svelte/icons/milestone';
import RouterIcon from '@lucide/svelte/icons/router';
import Activity from '@lucide/svelte/icons/activity';
import Cable from '@lucide/svelte/icons/cable';
import Handshake from '@lucide/svelte/icons/handshake';
import LibraryBig from '@lucide/svelte/icons/library-big';
import BookOpen from '@lucide/svelte/icons/book-open';
import Rocket from '@lucide/svelte/icons/rocket';
import GitFork from '@lucide/svelte/icons/git-fork';
import Package from '@lucide/svelte/icons/package';
import ChartNoAxesColumn from '@lucide/svelte/icons/chart-no-axes-column';
import ShipWheel from '@lucide/svelte/icons/ship-wheel';
import Sheet from '@lucide/svelte/icons/sheet';
import VenetianMask from '@lucide/svelte/icons/venetian-mask';
import FileStack from '@lucide/svelte/icons/file-stack';
import Hammer from '@lucide/svelte/icons/hammer';
import MemoryStick from '@lucide/svelte/icons/memory-stick';
import CodeXml from '@lucide/svelte/icons/code-xml';
import Tags from '@lucide/svelte/icons/tags';
import ScrollText from '@lucide/svelte/icons/scroll-text';
import GitCompareArrows from '@lucide/svelte/icons/git-compare-arrows';
import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
import Gauge from '@lucide/svelte/icons/gauge';
import ArrowUpCircle from '@lucide/svelte/icons/arrow-up-circle';
import MonitorX from '@lucide/svelte/icons/monitor-x';
import ServerCrash from '@lucide/svelte/icons/server-crash';
import ShieldAlert from '@lucide/svelte/icons/shield-alert';
import Siren from '@lucide/svelte/icons/siren';

export type Tool = {
	slug: string;
	name: string;
	desc: string;
	category: string;
	icon: Component<{ class?: string; size?: number | string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
	/** 검색용 별칭 (영문 이름, 흔히 쓰는 다른 말) */
	keywords?: string;
	/**
	 * 넓게 볼 도구: 본문 최대 폭 없이 화면을 다 쓴다. 기준은 결과가 기본으로 두 칸(입력·결과 나란히, 둘 비교)이거나
	 * 열 많은 표·긴 로그·코드 줄·캔버스가 주 결과인 도구 (붙여 넣는 로그·덤프 분석기는 모두). 작은 폼 위주 도구
	 * (암호·인코딩·생성기·계산기)는 좁게 둔다.
	 */
	wide?: boolean;
};

/** 본문 폭 설정 (이 브라우저의 localStorage): auto 는 도구별 기본, wide 는 모든 도구를 넓게 */
export type WidthPref = 'auto' | 'wide';
export const WIDTH_KEY = 'layout-width';

/** 새 도구를 추가하면 src/routes/<slug>/+page.svelte 를 만들고 여기에 등록한다. */
export const tools: Tool[] = [
	{ slug: 'password-hash', name: '패스워드 해시', desc: 'bcrypt · Argon2 · scrypt · PBKDF2 · crypt($1$ $5$ $6$ $apr1$) 생성/검증', category: '암호화', icon: ShieldCheck, keywords: 'password hash bcrypt argon2 비밀번호 검증' },
	{ slug: 'password', name: '비밀번호 생성기', desc: '길이·문자 종류 지정, 강도(엔트로피) 표시, 대량 생성', category: '암호화', icon: RectangleEllipsis, keywords: 'password generator random 랜덤 암호' },
	{ slug: 'keypair', name: '비대칭키 생성기', desc: 'RSA · ECDSA · Ed25519 · X25519 → PEM / OpenSSH / JWK, 양자내성 ML-KEM · ML-DSA · SLH-DSA (NIST PQC) → PEM / Raw / JWK, 서명·캡슐화 테스트', category: '암호화', icon: KeyRound, keywords: 'keypair rsa ecdsa ssh-keygen 공개키 개인키 pem jwk post-quantum pqc kyber dilithium mlkem mldsa 양자내성 slh-dsa sphincs' },
	{ slug: 'hash', name: '해시 생성기', desc: 'MD5 · SHA-1/2/3 · BLAKE · CRC32 등, HMAC, 파일 해시', category: '암호화', icon: Hash, keywords: 'hash md5 sha256 sha1 hmac checksum 체크섬' },
	{ slug: 'aes', name: 'AES 암호화', desc: 'AES-GCM·CBC·CTR·ECB, ChaCha20-Poly1305 · openssl enc 호환 비밀번호 암호화', category: '암호화', icon: Lock, keywords: 'aes encrypt decrypt 복호화 chacha openssl cipher' },
	{ slug: 'jasypt', name: 'Jasypt 암호화', desc: 'Spring 설정 ENC(...) 암호화·복호화 (jasypt-spring-boot 3.x AES-256 · 2.x PBEWithMD5AndDES), 설정 파일 한꺼번에, 알고리즘 추정', category: '암호화', icon: LockKeyhole, keywords: 'jasypt enc decrypt encrypt spring boot properties yml 설정 암호화 복호화 pbewithmd5anddes pbewithhmacsha512andaes_256 jasypt-spring-boot 비밀번호' },
	{ slug: 'x509', name: 'X.509 인증서 디코더', desc: 'PEM·DER 인증서·체인·CSR·p7b 해석, 만료일·SAN·지문·핀, 서명·체인 순서·도메인 확인', category: '암호화', icon: FileBadge, keywords: 'x509 certificate ssl tls cert csr pem 인증서 만료' },
	{ slug: 'keystore', name: '키스토어 (JKS · PKCS12)', desc: 'JKS·PKCS12·JCEKS 열기·만료일 확인, 별칭 변경·항목 삭제, PEM 키·인증서 추가, 자체 서명 인증서, PKCS12·JKS 로 저장', category: '암호화', icon: KeySquare, keywords: 'keystore truststore jks pkcs12 p12 pfx jceks keytool 키스토어 트러스트스토어 cacerts spring boot ssl https 인증서 변환 self-signed 자체 서명 importkeystore' },
	{ slug: 'otp', name: 'OTP (TOTP · HOTP)', desc: 'Google Authenticator 6자리 코드 계산·확인(시계 어긋남 칸 수), Base32 비밀키 만들기, otpauth:// 주소·QR 만들기·읽기 (RFC 6238·4226, SHA1·256·512)', category: '암호화', icon: TimerReset, keywords: 'otp totp hotp 2fa mfa google authenticator 2단계 인증 일회용 비밀번호 otpauth base32 qr rfc 6238 4226' },
	{ slug: 'jwt', name: 'JWT 디코더 · 서명', desc: 'JWT 디코딩·만료 확인, HS·RS·PS·ES·EdDSA 서명 검증(PEM·JWK·JWKS)과 토큰 만들기', category: '암호화', icon: Ticket, keywords: 'jwt token 토큰 jws bearer jwk jwks sign 서명 rs256 es256 hs256' },
	{ slug: 'oauth', name: 'OAuth · OIDC 도우미', desc: 'PKCE code_verifier·challenge, 인가 요청 URL 만들기·읽기(콜백 오류 코드 설명, state·iss 확인, 토큰 요청 curl), discovery 문서 점검, id_token 서명·iss·aud·exp·nonce·at_hash 검사', category: '암호화', icon: KeyRound, keywords: 'oauth oauth2 oidc openid connect pkce code_verifier code_challenge authorization code redirect_uri state nonce id_token at_hash discovery well-known openid-configuration jwks keycloak auth0 okta spring security login_required invalid_grant' },
	{ slug: 'base64', name: 'Base64', desc: '텍스트/파일 Base64 인코딩 · 디코딩 (URL-safe 지원), gzip·zlib 압축 풀기·만들기 (H4sI…), HTTP Basic 인증 헤더 만들기·풀기', category: '인코딩', icon: FileCode, keywords: 'base64 encode decode 인코딩 디코딩 gzip gunzip zlib deflate inflate 압축 해제 h4si 1f8b basic auth authorization 인증 헤더 curl -u' },
	{ slug: 'url', name: 'URL 인코딩 · 파서', desc: '퍼센트 인코딩(UTF-8·EUC-KR, Java URLEncoder 방식), URL 분해·쿼리 파라미터 편집', category: '인코딩', icon: Link, keywords: 'url encode decode percent urlencoder query 쿼리 퍼센트' },
	{ slug: 'uuid', name: 'UUID / ULID / NanoID', desc: 'UUID v4·v7, ULID, NanoID(알파벳·길이·충돌 확률) 생성 · ID에서 생성 시각 추출', category: '인코딩', icon: IdCard, keywords: 'uuid ulid guid id 생성 nanoid nano id 짧은 id short id 충돌 확률 collision' },
	{ slug: 'timestamp', name: '타임스탬프 변환', desc: 'Unix 초·ms·µs·ns ↔ 날짜, KST 등 시간대 변환', category: '인코딩', icon: Clock3, keywords: 'timestamp unix epoch date time 날짜 시간 시간대' },
	{ slug: 'date-format', name: '날짜 포맷 패턴 테스터', desc: 'Java DateTimeFormatter·SimpleDateFormat, MySQL DATE_FORMAT, PostgreSQL to_char, Python strftime, dayjs, date-fns 패턴을 풀어 찍어 보고 YYYY·DD·mm·hh 함정 짚기, 다른 언어 패턴으로 바꾸기', category: '인코딩', icon: CalendarClock, keywords: 'date format pattern 날짜 포맷 형식 datetimeformatter simpledateformat yyyy YYYY week year 주 기준 연도 date_format to_char strftime dayjs moment date-fns iso week' },
	{ slug: 'cron', name: 'Cron 표현식', desc: 'crontab·Spring·Quartz cron 한국어 해석, 다음 실행 시각(시간대별), 형식 변환', category: '인코딩', icon: CalendarClock, keywords: 'cron crontab quartz spring scheduled 스케줄 크론' },
	{ slug: 'bytes', name: '바이트 변환', desc: '문자열·정수·실수·타임스탬프 ↔ 바이트 (hex, Base64, Java byte[]), 엔디안, 2~36진법 변환·2의 보수 (크기 제한 없음)', category: '인코딩', icon: Binary, keywords: 'bytes hex endian byte[] 16진수 바이트 진법 변환 radix base 2진수 8진수 binary octal decimal hexadecimal 2의 보수 two complement' },
	{ slug: 'protobuf', name: 'Protobuf 디코더', desc: '.proto 없이 Protobuf 바이트(16진수·Base64) → 필드·와이어 타입·값, int·sint·fixed·float·문자열·중첩·packed 해석, protoc --decode_raw 형식, gRPC 프레임', category: '인코딩', icon: Boxes, keywords: 'protobuf protocol buffers grpc grpc-web decode_raw protoc 디코드 바이너리 wire varint zigzag 프로토버프' },
	{ slug: 'ascii', name: 'ASCII · 문자 코드', desc: 'ASCII 표(제어 문자·Ctrl 키·이스케이프), 문자 ↔ 10진·16진·\\u·&#x;·%XX, 키보드 key·code·keyCode, ASCII 아트(글자 배너·banner.txt, 그림 → 글자·점자)', category: '인코딩', icon: Keyboard, keywords: 'ascii art 아스키 아트 banner 배너 banner.txt figlet braille 점자 image to ascii 아스키 코드표 char code unicode 유니코드 escape 이스케이프 keycode 키코드 keyboard 키보드 control character 제어문자 latin1 cp1252 html entity 엔티티' },
	{ slug: 'json', wide: true, name: 'JSON 포매터 · jq · 스키마', desc: '정렬·압축, 접는 트리, 경로 복사, 큰 숫자 보존, 이스케이프된 JSON 풀기. jq(1.8, WebAssembly)·JSONPath(RFC 9535) 식 실행, 예시로 JSON Schema 만들기·스키마로 검사 (Draft 2020-12·7)', category: '텍스트', icon: Braces, keywords: 'json formatter pretty beautify minify 정렬 jq jsonpath json query filter 질의 select map group_by rfc 9535 jayway 필터 추출 json schema 스키마 validate validator 검증 draft 2020-12 ajv' },
	{ slug: 'regex', name: '정규식 테스터', desc: '실시간 매치 하이라이트, 캡처 그룹, 치환·split, Java/Python 코드로 복사', category: '텍스트', icon: Regex, keywords: 'regex regexp 정규표현식 pattern' },
	{ slug: 'diff', wide: true, name: 'Diff', desc: '텍스트 diff (나란히/통합, 단어·글자 강조, patch) · JSON 구조 비교', category: '텍스트', icon: Diff, keywords: 'diff compare 비교 patch 차이' },
	{ slug: 'sql', name: 'SQL 포맷 · 바인딩', desc: 'MyBatis·Hibernate 로그의 ? 에 파라미터를 채워 실행 가능한 SQL로, SQL 정렬·한 줄 압축 (MySQL·PostgreSQL·Oracle 등)', category: '텍스트', icon: Database, keywords: 'sql format formatter beautify mybatis hibernate jpa bind parameter 바인딩 파라미터 로그 쿼리 prepared statement' },
	{ slug: 'explain', name: '실행 계획 (EXPLAIN)', desc: 'PostgreSQL·MySQL·MariaDB EXPLAIN (ANALYZE·JSON·TREE·표) → 트리, 단계별 시간·행 수 추정 오차, 전체 스캔·디스크 정렬·상관 서브쿼리 짚기', category: '텍스트', icon: ListTree, keywords: 'explain analyze query plan 실행 계획 쿼리 느림 slow query index 인덱스 seq scan full scan filesort postgresql mysql mariadb 튜닝 옵티마이저' },
	{ slug: 'locks', wide: true, name: 'DB 데드락 · 락 분석', desc: 'SHOW ENGINE INNODB STATUS·PostgreSQL deadlock 로그·data_locks·pg_locks 를 풀어 트랜잭션별로 잡은 락과 기다린 락, 데드락 모양(반대 순서·갭 락·인덱스 경로)과 고치는 법', category: '텍스트', icon: Lock, keywords: 'deadlock 데드락 lock 락 innodb status latest detected deadlock gap lock next-key insert intention 갭락 mysql mariadb postgresql pg_locks pg_stat_activity pg_blocking_pids data_locks innodb_lock_waits lock wait timeout 1213 1205 40P01 트랜잭션' },
	{ slug: 'fakedata', name: '테스트 데이터', desc: '한글 이름·주소·휴대폰·사업자번호 등 가짜 데이터 → JSON·CSV·SQL INSERT, CREATE TABLE 에서 컬럼 추론, 한글·Lorem ipsum 더미 글 (문단·글자·바이트 수 맞춤)', category: '텍스트', icon: TableProperties, keywords: 'fake data mock dummy faker seed generator test 더미 가짜 테스트 데이터 샘플 insert csv 목업 사업자등록번호 lorem ipsum 더미 텍스트 dummy text 한글 더미 placeholder' },
	{ slug: 'xml', name: 'XML 정렬 · XPath · JSON', desc: 'XML 정렬·압축과 잘못된 곳 줄·칸 짚기(libxml2 와 같은 판정), XPath 1.0 으로 값 고르기, XML ↔ JSON(xmltodict 규칙: @속성·#text·배열)', category: '텍스트', icon: CodeXml, keywords: 'xml formatter pretty print beautify minify 정렬 압축 xpath xmllint soap wsdl xsd pom logback well-formed 검증 xml to json json to xml xmltodict 네임스페이스 namespace cdata' },
	{ slug: 'yaml', name: 'YAML · properties · TOML 변환', desc: 'Spring 설정 YAML ↔ properties ↔ JSON ↔ 환경변수·K8s env ↔ TOML, 0123→83·off→false 같은 YAML 1.1 함정 표시', category: '텍스트', icon: FileCog, keywords: 'yaml yml properties spring boot application env 환경변수 kubernetes k8s json 설정 config toml cargo pyproject' },
	{ slug: 'codegen', wide: true, name: 'JSON · DDL → 코드', desc: 'JSON 예시 → Kotlin data class·Java record·TypeScript·Go struct·Zod·Rust serde·C#, CREATE TABLE(MySQL·PostgreSQL·Oracle·SQL Server) → JPA 엔티티(Kotlin·Java, 연관관계·Lombok)·ERD(Mermaid erDiagram)', category: '텍스트', icon: CodeXml, keywords: 'json to kotlin java record typescript interface go struct zod schema rust serde c# csharp system.text.json data class dto 코드 생성 ddl create table jpa entity hibernate 엔티티 변환 erd er diagram erdiagram 테이블 관계도 mermaid' },
	{ slug: 'text', name: '문자열 · 한글 도구', desc: 'camelCase·snake_case 변환, DB 컬럼 길이·바이트(UTF-8·CP949), 보이지 않는 문자·NFD 찾기, 한영 오타·자모·초성, JSON·Java·SQL·셸·정규식 이스케이프, 목록 비교·정렬·중복 제거', category: '텍스트', icon: CaseSensitive, keywords: 'case camel snake kebab byte length 바이트 길이 varchar nfd 자모 초성 한영 오타 zero-width 공백 native2ascii unicode escape unescape 이스케이프 html entity 엔티티 shell quote 정규식 list compare 목록 비교 차집합 교집합 sort uniq 중복 제거 정렬 natural sql in' },
	{ slug: 'emoji', name: '이모지 · 글자 정보', desc: '이모지를 한국어 이름·초성·키워드로 찾아 복사(피부색), 글자의 코드 포인트·UTF-8 바이트·언어별 길이(JS·Java·Python·MySQL)·utf8mb3 저장 가능 여부·이스케이프', category: '텍스트', icon: Smile, keywords: 'emoji 이모지 이모티콘 검색 찾기 복사 unicode 유니코드 code point 코드 포인트 utf-8 utf-16 surrogate 서로게이트 length 길이 utf8mb4 utf8mb3 incorrect string value 1366 zwj grapheme 피부색 skin tone' },
	{ slug: 'mojibake', name: '깨진 한글 복구', desc: 'ì•ˆë…•·¾È³ç·Ã¬â€¢ 같은 깨진 글을 UTF-8·EUC-KR·ISO-8859-1 조합으로 되돌리고 원인(Tomcat·MySQL·엑셀·윈도 콘솔) 짚기', category: '텍스트', icon: Languages, keywords: 'mojibake 깨짐 깨진 한글 인코딩 encoding utf-8 euc-kr cp949 ms949 iso-8859-1 latin1 charset 문자셋 복구 물음표 ??? 뷁' },
	{ slug: 'qr', name: 'QR · 바코드', desc: 'QR(Wi-Fi·연락처·로고), EAN·Code128·DataMatrix 등 생성 / 이미지에서 읽기', category: '이미지', icon: QrCode, keywords: 'qr barcode qrcode 바코드 큐알' },
	{ slug: 'image-edit', wide: true, name: '이미지 편집 · 변환 · 배경 제거', desc: '모자이크·가리기, 스크린샷 속 민감정보 자동 가리기(글자 인식), 도형·화살표·텍스트·번호·돋보기 주석, 자르기·크기, 자동 저장·이어서 편집, 단축키. 여러 장을 PNG·JPG·WebP·AVIF 로 변환·리사이즈 (GIF·SVG·BMP·ICO 입력). AI 배경 제거(모델은 처음 한 번만 받아 저장) → 투명 PNG·편집으로', category: '이미지', icon: Crop, keywords: 'image edit mosaic blur crop annotate arrow highlight resize 모자이크 자르기 캡처 주석 형광펜 화살표 image convert resize webp png jpg 리사이즈 변환 gif svg bmp ico avif 포맷 일괄 background remove 누끼 배경 투명 ai 배경 제거 background removal 배경 지우기 magnifier zoom callout 돋보기 확대 auto redact ocr 자동 가리기 개인정보 민감정보 autosave 자동 저장' },
	{ slug: 'image-gen', name: '테스트 이미지 생성', desc: '자리 표시 그림(크기·색·글자), 무늬 배경(그러데이션·노이즈·삼각형), identicon·이름 머리글자 아바타, 업로드 시험 파일 — 정확한 바이트 수(한도 −1·딱·+1), EXIF 방향 1~8, CMYK·16비트·애니메이션·압축 폭탄·잘린 파일. PNG·JPEG·WebP·GIF·BMP·ICO', category: '이미지', icon: ImagePlus, keywords: 'placeholder image dummy image generator random image test image 더미 이미지 자리 표시 플레이스홀더 랜덤 이미지 무늬 패턴 그러데이션 배경 노이즈 identicon avatar 아바타 프로필 이니셜 업로드 테스트 파일 크기 용량 exif orientation 방향 cmyk 압축 폭탄 decompression bomb max-file-size client_max_body_size og image' },
	{ slug: 'web', name: 'HTML · 웹 자산', desc: '복사한 웹 페이지·문서 HTML → Markdown, SVG 줄이기, data URI, 파비콘 세트(ico·PNG·apple-touch-icon·manifest), OG·트위터 카드 미리보기·점검', category: '이미지', icon: Globe, keywords: 'html to markdown html2md turndown 마크다운 변환 복사 붙여넣기 svg optimize svgo minify 최적화 data uri base64 이미지 인라인 favicon 파비콘 ico apple-touch-icon manifest webmanifest pwa og open graph opengraph twitter card meta 메타 태그 공유 미리보기 카카오 링크 미리보기' },
	{ slug: 'ocr', name: '글자 인식 (OCR)', desc: '스크린샷·사진의 한국어·영어 글자를 텍스트로 (붙여넣기, 위치 표시, 코드 들여쓰기 유지). PaddleOCR 모델을 브라우저에서 실행', category: '이미지', icon: ScanText, keywords: 'ocr 글자 인식 텍스트 추출 문자 인식 이미지 텍스트 스크린샷 캡처 사진 paddleocr 한글 인식 복사' },
	{ slug: 'color', name: '색상 변환 · 대비', desc: 'HEX·RGB·HSL·OKLCH·Lab 변환, WCAG 대비 검사와 기준을 넘는 색 제안, 명도 단계 팔레트', category: '이미지', icon: Palette, keywords: 'color colour hex rgb hsl oklch contrast wcag 색 컬러 대비 접근성 팔레트' },
	{ slug: 'md-to-pdf', name: 'Markdown → PDF · DOCX · Mermaid', desc: 'md 작성/업로드(그림 파일·폴더째 함께), 미리보기 후 PDF로 저장하거나 Word(.docx)로 내보내기(제목 스타일·목록·표·코드·그림·다이어그램). Mermaid 편집기 탭: 순서도·시퀀스·ERD·간트 등을 고치는 대로 그려 보고 SVG·PNG 저장, 문서에 넣기', category: '문서', icon: FileText, keywords: 'markdown md pdf docx word 워드 mermaid 마크다운 이미지 그림 image obsidian 폴더 다이어그램 diagram flowchart sequence erd gantt 순서도 시퀀스 svg png' },
	{ slug: 'hwp', name: '한글 · 워드 문서 (HWP · DOCX)', desc: '한글(.hwp · .hwpx) 파일을 원본 모양으로 보기(배포용 문서 포함), 한글·워드(.docx) 문서의 글·표·그림 꺼내기: 텍스트·Markdown 복사, 표를 CSV·엑셀로', category: '문서', icon: FileSearch, keywords: 'hwp hwpx 한글 아래아한글 한컴 문서 뷰어 hwp viewer 보기 열기 배포용 인쇄 pdf 변환 텍스트 추출 표 csv 엑셀 markdown 마크다운 hwp to text docx word 워드 ms word docx to markdown docx to text' },
	{ slug: 'epub', name: 'TXT → EPUB · EPUB 보기', desc: 'txt 소설·글을 전자책(EPUB)으로: 인코딩(UTF-8·CP949) 자동, 「제 1 화」「1장」「Chapter 1」 같은 제목 줄로 장·차례 나누기(정규식 직접 지정), 제목·지은이·표지, 빈 줄·강제 줄 바꿈 정리, 여러 파일을 한 번에 zip 으로. 보기 탭: EPUB·MOBI·AZW3·FB2·CBZ 를 쪽 넘김·스크롤로 읽기(차례·글자 크기·테마·읽던 자리, 책 속 스크립트 차단)', category: '문서', icon: BookOpen, keywords: 'epub txt 전자책 ebook e-book 변환 소설 웹소설 리디 크레마 코보 kobo 킨들 애플 북스 차례 목차 장 나누기 챕터 chapter 표지 cp949 euc-kr 여러 개 일괄 batch zip epub viewer 뷰어 리더 reader 보기 읽기 mobi azw3 fb2 cbz 만화' },
	{ slug: 'csv', wide: true, name: 'CSV · 엑셀', desc: 'xlsx·csv 열어 표로 보기(인코딩 UTF-8·CP949·구분자 자동), JSON·SQL INSERT·Markdown 표·CSV 로 바꾸기, 엑셀이 망가뜨린 값(앞자리 0 빠진 전화·우편번호, 지수 표기로 잘린 번호, 날짜로 바뀐 값) 찾기', category: '문서', icon: Sheet, keywords: 'csv excel xlsx 엑셀 스프레드시트 spreadsheet 표 table cp949 euc-kr 인코딩 bom json sql insert markdown tsv 앞자리 0 지수 e+ 깨짐 변환 시트' },
	{ slug: 'mask', name: '민감정보 가리기', desc: '로그·설정·문서의 이메일·전화·주민번호·카드번호·IP·JWT·API 키·비밀번호 값·쿠키를 찾아 가리기. 같은 값은 같은 가짜 값(user1@example.com, 192.0.2.1)으로 바꿔 문맥 유지, 종류별 켜고 끄기, 직접 가릴 말', category: '문서', icon: VenetianMask, keywords: 'mask redact 마스킹 가리기 개인정보 민감정보 pii 비식별 익명화 anonymize 주민번호 전화번호 카드번호 이메일 ip 토큰 jwt api key 비밀번호 password secret 로그 공유 sanitize' },
	{ slug: 'pdf', wide: true, name: 'PDF 합치기 · 나누기 · 쪽 편집', desc: '여러 PDF·그림을 한 PDF 로 합치기, 쪽 끌어서 순서 바꾸기·돌리기·지우기·복제, 범위·몇 쪽씩 나눠 받기, 고른 쪽만 뽑기, 그림 → PDF(A4·Letter·원래 크기), 암호 걸린 PDF 열기·새 암호 걸기', category: '문서', icon: FileStack, keywords: 'pdf merge split 합치기 병합 나누기 분할 자르기 쪽 페이지 page 순서 회전 돌리기 삭제 추출 뽑기 이미지 그림 jpg png to pdf 사진 암호 비밀번호 해제 unlock encrypt' },
	{ slug: 'dns', name: 'DNS 조회', desc: 'A·MX·TXT 등 레코드, 역방향(PTR), DNSSEC, Cloudflare·Google 비교, SPF·DMARC·DKIM 점검', category: '네트워크', icon: Globe, keywords: 'dns dig nslookup mx txt spf dmarc dkim 도메인' },
	{ slug: 'curl', name: 'curl 변환 · -v 분석', desc: 'curl ↔ fetch·Java HttpClient·Spring RestClient·Python requests, 크롬 Copy as cURL/fetch·HTTP 원문 읽기. curl -v 출력 → 리다이렉트별 요청·응답 흐름, 쿠키 고리·Authorization 빠짐·POST→GET·HTTP 오류·프록시·시간 초과 진단', category: '네트워크', icon: SquareTerminal, keywords: 'curl fetch http request httpclient resttemplate restclient webclient python requests axios postman 변환 코드 curl -v verbose 리다이렉트 redirect location 301 302 307 too many redirects maximum redirects followed 쿠키 cookie set-cookie authorization 401 403 404 502 503 504 bad gateway gateway timeout empty reply operation timed out connect tunnel proxy 프록시 -L location-trusted' },
	{ slug: 'requests', wide: true, name: 'API 요청 모음', desc: 'Postman 처럼 요청을 폼으로 편집·폴더로 저장, {{변수}} 를 환경별로 바꿔 끼우고 curl·fetch·Java·Python 코드로. Postman Collection·환경·Insomnia·HAR·OpenAPI(Swagger) 가져오기, Postman v2.1 내보내기. 보내지 않음 (브라우저에만 저장)', category: '네트워크', icon: LibraryBig, keywords: 'postman insomnia collection 컬렉션 환경 변수 environment api 요청 request http rest client har openapi swagger springdoc api-docs yaml 가져오기 내보내기 bearer basic api key form-data urlencoded 요청 모음 curl 생성' },
	{ slug: 'openapi-diff', wide: true, name: 'OpenAPI 비교', desc: 'Swagger 2.0·OpenAPI 3.0·3.1 두 버전 비교 → 없어진 엔드포인트, 새 필수 파라미터·필드, 타입 변경, enum 축소 같은 breaking change 를 요청·응답 방향에 맞게 판정, Markdown 보고서', category: '네트워크', icon: GitCompareArrows, keywords: 'openapi swagger diff compare breaking change 호환성 api 버전 비교 springdoc api-docs oasdiff changelog' },
	{ slug: 'http', name: 'HTTP 상태 코드 · 헤더', desc: '상태 코드와 Spring HttpStatus·예외, 헤더 레퍼런스, CORS 오류 원인 짚기(콘솔 오류 문구·curl 출력 붙여 넣기)와 Spring·nginx 설정 만들기, 확장자별 MIME 형식(nginx·Spring Boot·표준 비교)', category: '네트워크', icon: Server, keywords: 'http status code 상태 코드 404 500 header 헤더 mime content-type mime.types 확장자 cors preflight 사전 요청 access-control-allow-origin spring httpstatus cloudflare 52x nginx 499 blocked by cors policy has been blocked cross-origin request blocked 콘솔 오류 failed to fetch' },
	{ slug: 'ip', name: 'IP · CIDR 계산기', desc: 'IPv4·IPv6 대역 범위·넷마스크·주소 수, 서브넷 나누기, 허용 목록 포함 확인, 대역 병합, MAC 주소 표기·제조사(OUI)·EUI-64', category: '네트워크', icon: Network, keywords: 'ip cidr subnet 서브넷 netmask 넷마스크 ipv6 대역 allowlist mac address mac 주소 oui vendor 제조사 eui-64 link local 링크 로컬 arp' },
	{ slug: 'ssh', name: 'SSH 연결 · 서버 로그 · 키 · 터널 · sshd', desc: 'ssh -vvv 출력 → 이름 풀기·TCP·버전 교환·키 교환·호스트 키·인증·세션 단계별 판정과 원본 줄, 점프 호스트 나눠 보기, 확인된 사실과 추정 원인 구분, 호스트·IP 가리기. 서버 로그 탭: journalctl -u ssh·auth.log·/var/log/secure 를 접속마다 묶어 거부 이유(StrictModes 권한·AllowUsers·DenyGroups·잠긴·만료 계정·셸 없음·chroot·포워딩 막힘·알고리즘 불일치), 무차별 대입·PerSourcePenalties·MaxStartups, sshd 시작 실패. 키 탭: 개인키 형식(OpenSSH·PEM·PKCS#8·.ppk)·암호·지문·짝 맞추기·invalid format 원인, authorized_keys 옵션, known_hosts 해시 찾기. config 탭: ssh -G 처럼 적용되는 값과 무시된 줄. 터널 탭: -L·-R·-D·-J 명령·~/.ssh/config·systemd·autossh 만들기와 명령 풀어 보기, 연결 경로 그림과 서버 조건. sshd_config 탭: Include 조각까지 펼쳐 접속마다 sshd -T 처럼 적용되는 값·무시된 줄·점검, sshd_config.d 강화 조각과 적용 순서', category: '네트워크', icon: Cable, keywords: 'auth.log journalctl secure sshd 로그 서버 로그 accepted publickey failed password invalid user authentication refused bad ownership or modes not allowed because allowusers denyusers account is locked chroot directory brute force 무차별 대입 fail2ban persourcepenalties maxstartups bind to port failed no hostkeys available ssh -vvv debug1 openssh sshd 접속 안됨 연결 실패 permission denied publickey connection refused timed out host key verification failed remote host identification has changed no matching key exchange kex_exchange_identification too many authentication failures proxyjump 점프 호스트 bastion 배스천 authorized_keys known_hosts 로그 분석 ssh key 키 개인키 공개키 id_ed25519 id_rsa fingerprint 지문 ssh-keygen authorized_keys known_hosts ppk putty puttygen invalid format load key passphrase ssh config ~/.ssh/config host match proxyjump identityfile identitiesonly ssh -G 터널 tunnel 포트 포워딩 port forwarding ssh -L ssh -R ssh -D socks localforward remoteforward autossh 리버스 터널 reverse tunnel gatewayports sshd_config sshd -T sshd -t 서버 설정 permitrootlogin passwordauthentication 비밀번호 로그인 끄기 cloud-init 50-cloud-init.conf sshd_config.d match allowusers allowgroups chroot sftp 전용 하드닝 hardening allowtcpforwarding' },
	{ slug: 'tls', name: 'TLS 핸드셰이크 분석', desc: 'openssl s_client · curl -v 출력 → TCP·버전·암호 협상·인증서·체인 신뢰·호스트 이름·클라이언트 인증서 단계별 판정, 체인 그림, 중간 인증서 누락·만료·이름 불일치·사설 CA·mTLS 짚기, s_client 가 확인하지 않은 이름도 인증서로 비교', category: '네트워크', icon: Handshake, keywords: 'tls ssl https handshake 핸드셰이크 openssl s_client curl -v certificate verify failed unable to get local issuer certificate self signed certificate has expired hostname mismatch no alternative certificate subject name wrong version number protocol version handshake failure sni alpn mtls client certificate 클라이언트 인증서 중간 인증서 fullchain 인증서 체인 만료 사설 ca' },
	{ slug: 'docker', wide: true, name: 'Docker · 컨테이너', desc: 'docker run ↔ compose, Dockerfile 점검(베이스 이미지 런타임·배포판 지원 종료)·Spring Boot Dockerfile 만들기, 컨테이너 JVM 힙 계산, docker stats·kubectl top 메모리 여유·한도 없음·늘어나는 컨테이너, docker system df 디스크 정리(prune 명령마다 돌아올 양), docker ps -a·docker inspect 로 컨테이너가 죽은 이유(종료 코드 126·127·137·139·143, OOMKilled, 재시작 반복, unhealthy), compose → Kubernetes, compose·K8s 매니페스트 구조 그림과 끊긴 연결 점검(selector·targetPort·없는 볼륨·네트워크·키, healthcheck 없는 service_healthy, 포트 충돌, 컨테이너 안 localhost)', category: '인프라', icon: Container, keywords: 'docker system df prune 디스크 용량 정리 볼륨 build cache 빌드 캐시 dangling kubectl top pods 베이스 이미지 base image from eol 지원 종료 openjdk deprecated docker stats 도커 스탯 메모리 사용량 mem usage limit 한도 memory leak 누수 컨테이너 메모리 compose stats docker compose dockerfile run kubernetes k8s kompose deployment service helm container 컨테이너 도커 jvm heap 힙 메모리 maxrampercentage oomkilled spring boot jib buildpacks paketo layered jar hadolint lint docker-compose.yml compose.yaml 구조 시각화 그림 다이어그램 topology 토폴로지 depends_on networks volumes manifest 매니페스트 ingress selector endpoints targetport configmap secret pvc hpa template ps inspect exited oomkilled 137 139 143 restarting unhealthy healthcheck 종료코드 exit code' },
	{ slug: 'nginx', name: 'nginx 설정 만들기 · 읽기', desc: 'Spring Boot 리버스 프록시: HTTPS·Let\'s Encrypt·HTTP/2·WebSocket·X-Forwarded·업로드 크기·타임아웃·gzip·보안 헤더·SPA+API, Spring forward-headers 설정. 붙여 넣은 설정에서 요청이 어느 server·location 으로 가는지, proxy_pass 뒤 백엔드 주소 따라가기, error.log·nginx -t 로 502·504·413·403 이 난 까닭', category: '인프라', icon: Waypoints, keywords: 'nginx reverse proxy 리버스 프록시 https ssl tls letsencrypt certbot http2 websocket stomp x-forwarded-for proxy_pass upstream 413 504 client_max_body_size spa vue react 설정 location 매칭 순서 정규식 ^~ rewrite try_files alias nginx -T 디버그 error.log 오류 로그 502 bad gateway gateway timeout upstream timed out connection refused emerg' },
	{ slug: 'apache', name: 'Apache 설정 만들기', desc: 'Spring Boot 앞 Apache httpd 2.4 리버스 프록시 VirtualHost: HTTPS·Let\'s Encrypt·HTTP/2·WebSocket(2.4.47+ upgrade·이전 wstunnel)·X-Forwarded·업로드 크기·타임아웃·gzip·보안 헤더·여러 백엔드(balancer·ROUTEID 쿠키)·SPA+API, Debian·RHEL·Docker 별 파일 위치와 켤 모듈, Spring forward-headers 설정', category: '인프라', icon: Route, keywords: 'apache httpd apache2 아파치 reverse proxy 리버스 프록시 virtualhost proxypass proxypassreverse mod_proxy balancer balancermember stickysession a2enmod a2ensite https ssl letsencrypt certbot http2 websocket wstunnel x-forwarded-for limitrequestbody 413 504 spa fallbackresource' },
	{ slug: 'traefik', name: 'Traefik 설정 만들기', desc: 'Spring Boot 앞 Traefik v3: compose.yml(Docker 라벨)·traefik.yml·dynamic/*.yml, Let\'s Encrypt 자동 발급·HTTP→HTTPS·HTTP/2·보안 헤더·HSTS·업로드 크기(buffering)·초당 요청 제한(rateLimit)·응답 대기·압축, 여러 백엔드(weight·p2c·failover·sticky 쿠키)·SPA+API, 3.7 이상·이전 버전 문법, Spring forward-headers 설정', category: '인프라', icon: Split, keywords: 'traefik 트래픽 프록시 reverse proxy 리버스 프록시 docker compose labels 라벨 router middleware service entrypoint certresolver letsencrypt acme https http2 buffering maxrequestbodybytes ratelimit sticky cookie failover healthcheck p2c serverstransport responseheadertimeout spa' },
	{ slug: 'caddy', name: 'Caddy 설정 만들기', desc: 'Spring Boot 앞 Caddy 2 Caddyfile: 도메인만 적으면 HTTPS 자동 발급·갱신과 HTTP→HTTPS, HTTP/2·3·보안 헤더·HSTS·업로드 크기(request_body)·응답 대기·zstd·gzip, 여러 백엔드(가중치, 연결 적은 쪽, 같은 사용자는 같은 서버, 예비 서버)·헬스체크, SPA+API·정적 경로, Spring forward-headers 설정', category: '인프라', icon: Signpost, keywords: 'caddy 캐디 caddyfile reverse_proxy 리버스 프록시 reverse proxy auto https 자동 https letsencrypt zerossl acme tls http2 http3 request_body max_size encode zstd gzip lb_policy weighted_round_robin least_conn cookie first health_uri lb_try_duration response_header_timeout handle handle_path try_files file_server spa' },
	{ slug: 'haproxy', name: 'HAProxy 설정 만들기', desc: 'Spring Boot 앞 HAProxy haproxy.cfg 전체: HTTPS(PEM 합치기, certbot 갱신 훅)·HTTP→HTTPS·HTTP/2·TLS 1.2 이상·X-Forwarded·보안 헤더·HSTS·업로드 크기·초당 요청 제한(stick-table)·응답 대기·gzip, 여러 백엔드(가중치, 연결 적은 쪽, 예비 서버, 같은 사용자는 같은 서버, 헬스체크)·SPA+API, 패키지·Docker 배치, Spring forward-headers 설정', category: '인프라', icon: Milestone, keywords: 'haproxy 에이치에이프록시 haproxy.cfg load balancer 로드밸런서 로드 밸런서 reverse proxy 리버스 프록시 frontend backend acl use_backend default_backend balance roundrobin leastconn backup cookie insert sticky option httpchk health check forwardfor stick-table http_req_rate rate limit deny_status 413 429 timeout server tunnel ssl crt pem alpn h2 certbot letsencrypt compression spa' },
	{ slug: 'envoy', name: 'Envoy 설정 만들기', desc: 'Spring Boot 앞 Envoy envoy.yaml (정적 v3): HTTPS (certbot), HTTP→HTTPS, HTTP/2, TLS 1.2 이상, X-Forwarded, 보안 헤더, HSTS, 업로드 크기 (chunked 포함), 응답 대기, gzip, WebSocket, 여러 백엔드 (가중치, 요청 적은 쪽, 예비 서버, 같은 사용자는 같은 서버, 헬스체크, 이상 감지), SPA+API, Docker 실행 명령과 Spring forward-headers 설정', category: '인프라', icon: RouterIcon, keywords: 'envoy 엔보이 envoy.yaml envoyproxy 리버스 프록시 reverse proxy load balancer 로드밸런서 static_resources listener cluster http_connection_manager route virtual_host tls downstreamtlscontext alpn http2 buffer max_request_bytes compressor gzip upgrade_configs websocket round_robin least_request ring_hash hash_policy cookie health_checks outlier_detection priority backup x-forwarded-for use_remote_address' },
	{ slug: 'stacktrace', wide: true, name: '스택트레이스 · 스레드 덤프', desc: '예외 로그를 근본 원인부터·프레임워크 줄 접어 보기와 흔한 원인 설명, jstack·actuator 스레드 덤프의 데드락·락 경합·몰린 스레드 풀', category: '인프라', icon: Bug, keywords: 'stacktrace stack trace exception 예외 스택 트레이스 caused by root cause 근본 원인 thread dump 스레드 덤프 jstack jcmd kill -3 dump_to_file virtual thread 가상 스레드 deadlock 데드락 락 lock blocked hikari tomcat actuator threaddump java jvm spring 로그 log' },
	{ slug: 'spring-startup', wide: true, name: 'Spring Boot 시작 로그', desc: '앱이 안 뜰 때 시작 로그 → 실행·설정·빈·DB·웹 서버 단계별 판정, APPLICATION FAILED TO START·원인 사슬로 빈 없음·순환 참조·포트 충돌·DB 접속·설정 값·Java 버전 짚기, 느린 시작과 /actuator/startup 빈별 시간', category: '인프라', icon: Rocket, keywords: 'spring boot 스프링 부트 시작 실패 기동 안됨 application failed to start application run failed startup log 로그 bean 빈 no qualifying bean required a bean of type could not be found circular reference 순환 참조 port 8080 already in use 포트 datasource url hikari jpa hibernate flyway placeholder could not resolve placeholder failed to bind properties profile 프로필 unsupportedclassversionerror actuator startup 느린 시작' },
	{ slug: 'applog', wide: true, name: '애플리케이션 로그 분석', desc: '운영 중 로그(logback·log4j2·Spring Boot 기본, ECS·Logstash JSON) → 레벨·시간 분포, 같은 예외 묶기(횟수·처음·마지막·원인 설명), traceId 로 요청 하나 따라가기', category: '인프라', icon: ScrollText, keywords: 'application log logback log4j2 slf4j spring boot error warn exception 예외 그룹 traceid spanid mdc micrometer tracing sleuth ecs logstash json 운영 로그 분석 grep' },
	{ slug: 'metrics', wide: true, name: 'Actuator 메트릭 분석', desc: '/actuator/prometheus·/actuator/metrics 를 읽어 URI 별 요청·오류·p99, HikariCP 풀 고갈, Tomcat 스레드, JVM 메모리·GC·스레드를 정리하고 바닥난 자원을 짚음. 두 스냅숏의 증가량 비교', category: '인프라', icon: Gauge, keywords: 'actuator prometheus micrometer metrics 메트릭 openmetrics hikari hikaricp connection pool 커넥션 풀 pending timeout tomcat threads busy http_server_requests p99 percentile histogram jvm memory heap gc logback spring boot 모니터링 grafana' },
	{ slug: 'server-tools', name: '서버 작은 도구', desc: 'chmod 권한 계산, .gitignore 검사, systemd 서비스 유닛, logrotate 설정, 그리고 서버 출력 풀이: free, df, ulimit, vmstat, top, iostat, ss, netstat -s, sysctl, cgroup, /proc/pid/status, OOM killer 로그, systemctl status, lsof 를 붙여 넣으면 메모리·디스크·CPU·I/O·소켓 문제, accept 대기열 넘침·재전송과 죽은 프로세스, 멈춘 서비스, 파일 누수의 이유를 짚음', category: '인프라', icon: Server, keywords: '/proc/pid/status proc status vmrss vmswap rssanon threads 스레드 수 좀비 zombie cpus_allowed_list taskset cgroup cgroup v2 /sys/fs/cgroup cpu.max cpu.stat nr_throttled 쓰로틀링 throttling memory.max memory.events oom_kill pids.max 컨테이너 한도 container limit kubernetes limits maxrampercentage 힙 기본값 serialgc sysctl sysctl.conf sysctl.d somaxconn tcp_max_syn_backlog ip_local_port_range 포트 범위 tcp_keepalive_time keepalive swappiness overcommit max_map_count file-max pid_max 커널 설정 커널 파라미터 튜닝 netstat -s nstat /proc/net/netstat snmp tcp 통계 재전송 retransmit listen overflow accept 대기열 넘침 listenoverflows listendrops syn cookies rst abortonclose prune 받기 버퍼 chmod chown permission 권한 umask setuid setgid sticky rwx 755 644 gitignore git check-ignore systemd service unit systemctl journalctl logrotate copytruncate linux 리눅스 서버 free meminfo available swap df inode 디스크 ulimit nofile nproc limits vmstat iowait steal top load average zombie 좀비 iostat await util ss netstat close_wait time_wait 소켓 backlog oom oom-killer oomkilled dmesg journalctl 137 systemctl status failed start-limit 203/exec 217/user successexitstatus 143 daemon-reload 서비스 lsof /proc/pid/fd too many open files 열린 파일 deleted 지운 파일 du 누수' },
	{ slug: 'deps', wide: true, name: '의존성 트리 분석', desc: 'gradle dependencies·mvn dependency:tree → 버전 충돌(누가 무엇을 원했나), 낮아진 버전, 섞인 Spring·Jackson·Netty 버전, SLF4J 구현 둘·javax/jakarta, 어디서 들어왔나와 Gradle·Maven 고치기 설정, 전후 비교', category: '인프라', icon: GitFork, keywords: 'dependency dependencies 의존성 트리 gradle dependencies dependencyinsight maven mvn dependency:tree verbose omitted for conflict 버전 충돌 conflict nosuchmethoderror classnotfoundexception exclude exclusion constraints strictly bom spring boot jackson slf4j multiple providers 업그레이드 비교' },
	{ slug: 'vuln', wide: true, name: '취약점 검사 · 버전별', desc: 'tomcat 9.0.80·Maven 좌표·npm·PyPI 이름, 의존성 트리, pom.xml·build.gradle·lock 파일·SBOM·서버 패키지 목록(dpkg·apk·rpm)을 넣으면 그 버전에 걸린 CVE, 고쳐진 버전, 실제 공격 중(KEV)·악용 가능성(EPSS), 지원 종료와 올릴 버전. CVE 번호로 걸리는 패키지·버전 찾기, 올리기 전후 비교, 엑셀·CSV·Markdown 으로 저장', category: '인프라', icon: ShieldAlert, keywords: 'vulnerability vuln cve 취약점 보안 security osv ghsa github advisory kev epss nvd tomcat 톰캣 spring log4j nginx node 버전 업그레이드 패치 eol 지원 종료 dependency check sca pom gradle yarn pnpm go.sum cargo requirements sbom cyclonedx spdx purl log4shell debian ubuntu alpine rocky almalinux rhel dpkg apk rpm 패키지 리눅스 서버 컨테이너 이미지 전후 비교 poetry uv pipfile pipenv composer php gemfile ruby bundler nuget packages.lock.json dotnet 엑셀 excel xlsx csv markdown 내보내기 보고서' },
	{ slug: 'kev', wide: true, name: '실제 공격 취약점 (KEV)', desc: 'CISA KEV(실제 공격에 쓰인 취약점) 최근 추가 순, 내 제품 이름이 맞는 것 강조·지난번 뒤 새로 추가된 것 표시, 버전까지 적으면 그 버전에 걸리는지, CSV 저장, 내 제품 목록 파일로 옮기기', category: '인프라', icon: Siren, keywords: 'kev cisa known exploited vulnerabilities 실제 공격 취약점 뉴스 보안 공지 랜섬웨어 ransomware zero day 제로데이 cve 최신 취약점 fortinet ivanti citrix exchange' },
	{ slug: 'buildconv', wide: true, name: 'pom.xml ↔ build.gradle.kts', desc: 'Maven ↔ Gradle Kotlin DSL 변환: scope ↔ configuration, BOM(import ↔ platform·dependencyManagement), properties 변수, Spring Boot·Kotlin·Lombok·MapStruct 설정, 저장소. 옮기지 못한 것은 알려 줌', category: '인프라', icon: ArrowLeftRight, keywords: 'maven gradle pom.xml build.gradle.kts kotlin dsl convert 변환 마이그레이션 dependency scope implementation compileOnly runtimeOnly bom platform spring boot initializr' },
	{ slug: 'version', name: '버전 비교 · 범위', desc: 'npm ^1.2.3·~·x 범위, Maven [1.0,2.0)·권장 버전, Gradle 1.+·]1.0,2.0] 에 맞는 버전과 고를 버전, 각 도구의 버전 순서(rc·SNAPSHOT·Final·sp) 그대로 정렬·비교', category: '인프라', icon: Tags, keywords: 'version semver range caret tilde npm node-semver maven version range comparableversion gradle dynamic version 1.+ 버전 범위 비교 정렬 snapshot rc' },
	{ slug: 'jar', name: 'JAR · class 검사', desc: 'jar·war·.class → 실행에 필요한 Java(class 버전), MANIFEST·Multi-Release·모듈, Spring Boot jar 의 라이브러리별 버전·필요한 Java·겹친 클래스·SLF4J 둘·layers.idx, 클래스가 든 jar 찾기, UnsupportedClassVersionError 풀이', category: '인프라', icon: Package, keywords: 'jar war ear class 클래스 파일 버전 major version unsupportedclassversionerror unsupported class file major version 61 65 52 java 버전 manifest multi-release module-info fat jar boot-inf lib spring boot layers.idx 중복 클래스 duplicate class javap 압축 풀기' },
	{ slug: 'boot-upgrade', wide: true, name: 'Spring Boot 업그레이드 검사', desc: 'application.yml·코드·pom 을 넣으면 Boot 2.7→3→4 에서 바뀐 설정 키, javax→jakarta, 옮겨 간 클래스, Security API, 스타터, Java 버전을 줄 번호와 함께 짚고 고친 설정을 만들기', category: '인프라', icon: ArrowUpCircle, keywords: 'spring boot upgrade migration 업그레이드 마이그레이션 2.7 3.0 3.5 4.0 properties migrator deprecated jakarta javax WebSecurityConfigurerAdapter antMatchers MockBean jackson 3 starter webmvc' },
	{ slug: 'spring-config', wide: true, name: 'Spring 설정 도우미', desc: 'Boot 2.7·3·4 에 맞는 설정 키로: DBMS 별 JDBC URL·드라이버·Hikari·JPA(가진 URL 읽고 함정 짚기), 다중 DataSource 설정 클래스, Redis(Sentinel·Cluster·TLS), Kafka(SASL·MSK IAM·mTLS·JSON), Mail(Gmail·네이버·SES), HTTPS(PEM·키스토어·SSL bundle)', category: '인프라', icon: DatabaseZap, keywords: 'spring boot datasource jdbc url 데이터소스 접속 주소 driver-class-name 드라이버 hikari 커넥션 풀 jpa hibernate ddl-auto application.properties application.yml postgresql mysql mariadb oracle sid service name tns sqlserver mssql encrypt trustServerCertificate h2 tibero 티베로 multiple datasource 다중 멀티 데이터소스 EntityManagerFactory jdbcUrl is required with driverClassName public key retrieval redis lettuce sentinel cluster elasticache rediss kafka sasl scram msk iam confluent jaas trusted packages ErrorHandlingDeserializer mail smtp gmail 앱 비밀번호 naver 네이버 ses starttls 465 587 server.ssl https 인증서 letsencrypt pem keystore p12 ssl bundle mtls forward-headers-strategy' },
	{ slug: 'accesslog', wide: true, name: 'Access log 분석', desc: 'nginx·Apache·Tomcat(Spring Boot)·AWS ALB·Envoy·JSON access log → 시간대별 요청·오류, 경로별 p50/p95/p99, 느린 요청, IP·스캐너, 502·504·499 원인과 Envoy 응답 플래그 짚기. log_format·pattern 직접 지정', category: '인프라', icon: ChartNoAxesColumn, keywords: 'access log 액세스 로그 nginx apache tomcat accesslogvalve spring boot server.tomcat.accesslog alb elb aws envoy response_flags 응답 플래그 uf uh ut dc nr combined common log_format request_time upstream_response_time 502 504 499 460 p95 p99 응답 시간 latency 느린 요청 스캐너 봇 ip 상태 코드' },
	{ slug: 'k8s', wide: true, name: '쿠버네티스 파드 장애 분석', desc: 'kubectl get pods·describe pod·events·logs --previous → 파드마다 안 뜨는 이유: CrashLoopBackOff 종료 코드, OOMKilled(limit 과 -Xmx 비교), ImagePullBackOff, Pending(CPU·nodeSelector·PVC), ConfigMap·Secret 없음, probe 실패, init 컨테이너', category: '인프라', icon: ShipWheel, keywords: 'kubernetes k8s kubectl pod 파드 describe events logs previous crashloopbackoff oomkilled exit code 137 143 imagepullbackoff errimagepull pending failedscheduling insufficient cpu memory nodeselector affinity taint pvc unbound createcontainerconfigerror configmap secret failedmount liveness readiness startup probe init container evicted 재시작 k3s eks gke aks' },
	{ slug: 'build', wide: true, name: '빌드 실패 분석', desc: 'Gradle·Maven 빌드 출력 → 실패한 태스크·골, 컴파일 오류·실패한 테스트 목록, 의존성·플러그인을 못 받은 이유(DNS·401·인증서·프록시), Java 버전 불일치(Gradle JVM·release·toolchain), 빌드 스크립트 오타', category: '인프라', icon: Hammer, keywords: 'build 빌드 실패 gradle gradlew maven mvn build failed build failure what went wrong execution failed for task failed to execute goal compilejava cannot find symbol 컴파일 오류 test failed 테스트 실패 could not resolve could not find artifact could not transfer pkix 401 unsupported class file major version release version not supported toolchain plugin was not found script compilation error unresolved reference non-parseable pom ci github actions' },
	{ slug: 'heap-histo', wide: true, name: '힙 히스토그램 비교', desc: 'jmap -histo·jcmd GC.class_histogram → 힙을 차지한 클래스, 두 개 이상을 비교해 매번 늘어난 클래스와 같은 수로 함께 늘어난 묶음(붙잡은 컬렉션)으로 메모리 누수 후보 짚기', category: '인프라', icon: MemoryStick, keywords: 'heap histogram 힙 히스토그램 jmap histo live jcmd gc.class_histogram class histogram 메모리 누수 memory leak 객체 수 instances bytes 비교 diff hashmap node 캐시 outofmemoryerror heap dump mat' },
	{ slug: 'jvm-flags', wide: true, name: 'JVM 옵션 점검', desc: 'java 명령·JAVA_OPTS·ENTRYPOINT → 옵션 뜻, JDK 8·11·17·21·25 에서 뜨는지(실제 JVM 결과), GC 둘·Xms>Xmx 같은 충돌, 고른 JDK 용으로 고친 옵션(PermGen→Metaspace·CMS→G1·옛 GC 로그→-Xlog)', category: '인프라', icon: SlidersHorizontal, keywords: 'jvm options flags java_opts java_tool_options -xx xmx xms permsize maxpermsize metaspace cms g1 zgc 옵션 업그레이드 마이그레이션 jdk 8 11 17 21 25 deprecated obsolete unrecognized vm option xlog printgcdetails xloggc dockerfile entrypoint 자바 옵션' },
	{ slug: 'gclog', wide: true, name: 'GC 로그 분석', desc: 'JDK 8·9+ GC 로그(G1·Parallel·CMS·ZGC·Shenandoah) → 멈춤 시간·힙 그래프, 처리량·p99, Full GC·누수·Humongous·할당 대기 짚기', category: '인프라', icon: Activity, keywords: 'gc log garbage collection g1 zgc shenandoah parallel cms full gc pause heap 힙 메모리 누수 leak xlog printgcdetails 가비지 jvm 튜닝' },
	{ slug: 'hserr', wide: true, name: 'JVM 크래시 로그 (hs_err) 분석', desc: 'hs_err_pid*.log → 신호(SIGSEGV·SIGBUS)·문제 프레임이 네이티브 라이브러리·JVM·JIT 코드 중 어디인지, 네이티브 메모리 부족과 컨테이너 한도·스레드 수, 에이전트·JNI 라이브러리, 공유용 요약', category: '인프라', icon: ServerCrash, keywords: 'hs_err hs_err_pid jvm crash 크래시 fatal error java runtime environment sigsegv sigbus sigabrt sigill exception_access_violation problematic frame native memory allocation mmap malloc failed out of memory error insufficient memory jni libjvm jit c2 compilecommand core dump 코어 덤프 컨테이너 메모리' },
	{ slug: 'dmp', wide: true, name: 'Windows 덤프 (.dmp) 분석', desc: 'Windows 크래시 덤프(.dmp) → 예외 코드 풀이·죽은 모듈+오프셋·앱/Windows/외부 DLL 구분, C++ 예외 타입·what(), 스레드 CPU 시간, 블루스크린 버그체크, 이벤트 뷰어·Report.wer 글 풀기', category: '인프라', icon: MonitorX, keywords: 'dmp minidump mdmp dump crash 크래시 덤프 windows 윈도우 windbg analyze access violation c0000005 c0000409 c0000374 e06d7363 heap corruption stack overflow 블루스크린 bsod bugcheck 버그체크 memory.dmp wer report.wer 이벤트 뷰어 application error 1000 1026 appcrash bex64 procdump 응답 없음 hang' },
	{ slug: 'links', name: '개발 링크 모음', desc: 'JDK·Spring·Tomcat·Traefik·DB·Docker·K8s·언어·프론트엔드 공식 링크, 지원 중인 버전과 지원 종료일, 내 링크 추가', category: '참고', icon: Bookmark, keywords: 'links bookmark 링크 북마크 즐겨찾기 jdk temurin corretto zulu tomcat spring docker hub github eol end of life 지원 종료 lts 버전 다운로드' },
	{ slug: 'trending', name: '트렌딩 · GitHub · Hugging Face', desc: 'GitHub 에서 1일·7일·30일·1년 안에 새로 뜬 저장소(언어별), Hugging Face 트렌딩 모델·데이터셋·Spaces(주제별)', category: '참고', icon: TrendingUp, keywords: 'trending github hugging face huggingface 트렌드 인기 저장소 모델 데이터셋 spaces llm' }
];

export const categories = [...new Set(tools.map((t) => t.category))];

/** 이름·설명·별칭에서 찾기. 모든 단어가 들어 있어야 하고, 이름에서 맞으면 앞으로 */
export function searchTools(query: string): Tool[] {
	const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
	if (!words.length) return tools;
	const scored = tools.flatMap((t) => {
		const name = `${t.name} ${t.slug}`.toLowerCase();
		const all = `${name} ${t.desc} ${t.keywords ?? ''} ${t.category}`.toLowerCase();
		if (!words.every((w) => all.includes(w))) return [];
		const score = words.reduce((s, w) => s + (name.startsWith(w) ? 3 : name.includes(w) ? 2 : 0), 0);
		return [{ t, score }];
	});
	return scored.sort((a, b) => b.score - a.score).map((x) => x.t);
}

// ── 최근 사용 (이 브라우저에만 저장) ──
const RECENT_KEY = 'recent-tools';
export function getRecent(): string[] {
	try {
		return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]').filter((s: string) => tools.some((t) => t.slug === s));
	} catch {
		return [];
	}
}
export function pushRecent(slug: string) {
	try {
		localStorage.setItem(RECENT_KEY, JSON.stringify([slug, ...getRecent().filter((s) => s !== slug)].slice(0, 6)));
	} catch {
		/* 저장소를 못 쓰면 그냥 넘어간다 */
	}
}
