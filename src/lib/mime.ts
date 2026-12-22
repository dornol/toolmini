// 확장자 → Content-Type (/http MIME 탭). 표준(IANA·RFC) 값과, 실제 서버가 보내는 값:
// nginx 1.29 conf/mime.types · Tomcat 10.1 conf/web.xml (Spring Boot 내장 Tomcat 이 정적 파일에 씀) · spring-web 6.2 org/springframework/http/mime.types (MediaTypeFactory).
// 서버 열 세 개는 tests/fixtures/mime/make.sh 가 실제 파일에서 뽑은 ref.json 과 같아야 한다 (단위 시험).

export type MimeRow = { ext: string; std: string; nginx: string | null; tomcat: string | null; spring: string | null; desc: string };

const R: [string, string, string | null, string | null, string | null, string][] = [
	['html', 'text/html', 'text/html', 'text/html', 'text/html', '웹 페이지'],
	['htm', 'text/html', 'text/html', 'text/html', 'text/html', '웹 페이지'],
	['xhtml', 'application/xhtml+xml', 'application/xhtml+xml', 'application/xhtml+xml', 'application/xhtml+xml', 'XHTML'],
	['css', 'text/css', 'text/css', 'text/css', 'text/css', '스타일시트'],
	['js', 'text/javascript', 'application/javascript', 'text/javascript', 'text/javascript', 'JavaScript (RFC 9239 부터 text/javascript 가 표준)'],
	['mjs', 'text/javascript', null, 'text/javascript', 'text/javascript', 'ES 모듈 JavaScript'],
	['cjs', 'text/javascript', null, null, null, 'CommonJS JavaScript'],
	['json', 'application/json', 'application/json', 'application/json', 'application/json', 'JSON'],
	['jsonld', 'application/ld+json', null, null, null, 'JSON-LD'],
	['map', 'application/json', null, null, null, '소스맵'],
	['xml', 'application/xml', 'text/xml', 'application/xml', 'application/xml', 'XML (text/xml 도 쓰임)'],
	['txt', 'text/plain', 'text/plain', 'text/plain', 'text/plain', '글'],
	['csv', 'text/csv', null, 'text/csv', 'text/csv', 'CSV'],
	['tsv', 'text/tab-separated-values', null, 'text/tab-separated-values', 'text/tab-separated-values', 'TSV'],
	['md', 'text/markdown', null, null, null, 'Markdown'],
	['markdown', 'text/markdown', null, null, null, 'Markdown'],
	['yaml', 'application/yaml', null, null, null, 'YAML (RFC 9512)'],
	['yml', 'application/yaml', null, null, null, 'YAML (RFC 9512)'],
	['toml', 'application/toml', null, null, null, 'TOML'],
	['ini', 'text/plain', null, null, null, 'INI 설정'],
	['properties', 'text/plain', null, null, null, 'Java properties'],
	['log', 'text/plain', null, 'text/plain', 'text/plain', '로그'],
	['png', 'image/png', 'image/png', 'image/png', 'image/png', 'PNG'],
	['jpg', 'image/jpeg', 'image/jpeg', 'image/jpeg', 'image/jpeg', 'JPEG'],
	['jpeg', 'image/jpeg', 'image/jpeg', 'image/jpeg', 'image/jpeg', 'JPEG'],
	['gif', 'image/gif', 'image/gif', 'image/gif', 'image/gif', 'GIF'],
	['webp', 'image/webp', 'image/webp', 'image/webp', 'image/webp', 'WebP'],
	['avif', 'image/avif', 'image/avif', 'image/avif', 'image/avif', 'AVIF'],
	['svg', 'image/svg+xml', 'image/svg+xml', 'image/svg+xml', 'image/svg+xml', 'SVG'],
	['svgz', 'image/svg+xml', 'image/svg+xml', 'image/svg+xml', 'image/svg+xml', 'gzip 한 SVG (Content-Encoding: gzip 도 필요)'],
	['ico', 'image/vnd.microsoft.icon', 'image/x-icon', 'image/x-icon', 'image/x-icon', '아이콘 (image/x-icon 도 쓰임)'],
	['bmp', 'image/bmp', 'image/x-ms-bmp', 'image/bmp', 'image/bmp', 'BMP'],
	['tif', 'image/tiff', 'image/tiff', 'image/tiff', 'image/tiff', 'TIFF'],
	['tiff', 'image/tiff', 'image/tiff', 'image/tiff', 'image/tiff', 'TIFF'],
	['heic', 'image/heic', null, null, null, 'HEIC (아이폰 사진)'],
	['heif', 'image/heif', null, null, null, 'HEIF'],
	['apng', 'image/apng', null, null, null, '움직이는 PNG'],
	['jxl', 'image/jxl', null, 'image/jxl', null, 'JPEG XL'],
	['woff', 'font/woff', 'font/woff', 'font/woff', 'font/woff', '웹 글꼴'],
	['woff2', 'font/woff2', 'font/woff2', 'font/woff2', 'font/woff2', '웹 글꼴 2'],
	['ttf', 'font/ttf', null, 'font/ttf', 'font/ttf', 'TrueType 글꼴'],
	['otf', 'font/otf', null, 'font/otf', 'font/otf', 'OpenType 글꼴'],
	['eot', 'application/vnd.ms-fontobject', 'application/vnd.ms-fontobject', 'application/vnd.ms-fontobject', 'application/vnd.ms-fontobject', '옛 IE 글꼴'],
	['mp3', 'audio/mpeg', 'audio/mpeg', 'audio/mpeg', 'audio/mpeg', 'MP3'],
	['wav', 'audio/wav', null, 'audio/x-wav', 'audio/x-wav', 'WAV'],
	['ogg', 'audio/ogg', 'audio/ogg', 'audio/ogg', 'audio/ogg', 'Ogg 소리'],
	['oga', 'audio/ogg', null, 'audio/ogg', 'audio/ogg', 'Ogg 소리'],
	['opus', 'audio/ogg', null, 'audio/ogg', 'audio/ogg', 'Opus (Ogg)'],
	['flac', 'audio/flac', null, 'audio/flac', 'audio/x-flac', 'FLAC'],
	['aac', 'audio/aac', null, 'audio/x-aac', 'audio/x-aac', 'AAC'],
	['m4a', 'audio/mp4', 'audio/x-m4a', 'audio/mp4', 'audio/mp4', 'M4A'],
	['weba', 'audio/webm', null, 'audio/webm', 'audio/webm', 'WebM 소리'],
	['mid', 'audio/midi', 'audio/midi', 'audio/midi', 'audio/midi', 'MIDI'],
	['midi', 'audio/midi', 'audio/midi', 'audio/midi', 'audio/midi', 'MIDI'],
	['mp4', 'video/mp4', 'video/mp4', 'video/mp4', 'video/mp4', 'MP4'],
	['m4v', 'video/mp4', 'video/x-m4v', 'video/mp4', 'video/x-m4v', 'M4V'],
	['webm', 'video/webm', 'video/webm', 'video/webm', 'video/webm', 'WebM'],
	['ogv', 'video/ogg', null, 'video/ogg', 'video/ogg', 'Ogg 동영상'],
	['mov', 'video/quicktime', 'video/quicktime', 'video/quicktime', 'video/quicktime', 'QuickTime'],
	['avi', 'video/x-msvideo', 'video/x-msvideo', 'video/x-msvideo', 'video/x-msvideo', 'AVI'],
	['mkv', 'video/x-matroska', null, 'video/x-matroska', 'video/x-matroska', 'Matroska'],
	['mpeg', 'video/mpeg', 'video/mpeg', 'video/mpeg', 'video/mpeg', 'MPEG'],
	['mpg', 'video/mpeg', 'video/mpeg', 'video/mpeg', 'video/mpeg', 'MPEG'],
	['3gp', 'video/3gpp', 'video/3gpp', 'video/3gpp', 'video/3gpp', '3GP'],
	['ts', 'video/mp2t', 'video/mp2t', 'video/mp2t', 'video/mp2t', 'MPEG-TS (HLS 조각, TypeScript 아님)'],
	['m3u8', 'application/vnd.apple.mpegurl', 'application/vnd.apple.mpegurl', 'application/vnd.apple.mpegurl', 'application/vnd.apple.mpegurl', 'HLS 재생 목록'],
	['mpd', 'application/dash+xml', null, null, null, 'DASH 재생 목록'],
	['pdf', 'application/pdf', 'application/pdf', 'application/pdf', 'application/pdf', 'PDF'],
	['zip', 'application/zip', 'application/zip', 'application/zip', 'application/zip', 'ZIP'],
	['gz', 'application/gzip', null, 'application/x-gzip', null, 'gzip'],
	['tgz', 'application/gzip', null, null, null, 'tar.gz'],
	['bz2', 'application/x-bzip2', null, 'application/x-bzip2', 'application/x-bzip2', 'bzip2'],
	['xz', 'application/x-xz', null, 'application/x-xz', 'application/x-xz', 'xz'],
	['7z', 'application/x-7z-compressed', 'application/x-7z-compressed', 'application/x-7z-compressed', 'application/x-7z-compressed', '7-Zip'],
	['rar', 'application/vnd.rar', 'application/x-rar-compressed', 'application/x-rar-compressed', 'application/x-rar-compressed', 'RAR'],
	['tar', 'application/x-tar', null, 'application/x-tar', 'application/x-tar', 'tar'],
	['zst', 'application/zstd', null, null, null, 'Zstandard'],
	['br', 'application/x-brotli', null, null, null, 'Brotli'],
	['jar', 'application/java-archive', 'application/java-archive', 'application/java-archive', 'application/java-archive', 'Java 아카이브'],
	['war', 'application/java-archive', 'application/java-archive', null, null, '웹 애플리케이션 아카이브'],
	['ear', 'application/java-archive', 'application/java-archive', null, null, '엔터프라이즈 아카이브'],
	['apk', 'application/vnd.android.package-archive', null, 'application/vnd.android.package-archive', 'application/vnd.android.package-archive', '안드로이드 앱'],
	['dmg', 'application/x-apple-diskimage', 'application/octet-stream', 'application/x-apple-diskimage', 'application/x-apple-diskimage', 'macOS 디스크 이미지'],
	['iso', 'application/x-iso9660-image', 'application/octet-stream', 'application/x-iso9660-image', 'application/x-iso9660-image', 'ISO 이미지'],
	['exe', 'application/vnd.microsoft.portable-executable', 'application/octet-stream', 'application/octet-stream', 'application/x-msdownload', 'Windows 실행 파일'],
	['msi', 'application/x-msi', 'application/octet-stream', 'application/x-msdownload', 'application/x-msdownload', 'Windows 설치 파일'],
	['deb', 'application/vnd.debian.binary-package', 'application/octet-stream', 'application/x-debian-package', 'application/x-debian-package', 'Debian 패키지'],
	['rpm', 'application/x-rpm', 'application/x-redhat-package-manager', null, null, 'RPM 패키지'],
	['bin', 'application/octet-stream', 'application/octet-stream', 'application/octet-stream', 'application/octet-stream', '바이너리'],
	['doc', 'application/msword', 'application/msword', 'application/msword', 'application/msword', 'Word 97-2003'],
	['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word'],
	['xls', 'application/vnd.ms-excel', 'application/vnd.ms-excel', 'application/vnd.ms-excel', 'application/vnd.ms-excel', 'Excel 97-2003'],
	['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel'],
	['ppt', 'application/vnd.ms-powerpoint', 'application/vnd.ms-powerpoint', 'application/vnd.ms-powerpoint', 'application/vnd.ms-powerpoint', 'PowerPoint 97-2003'],
	['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PowerPoint'],
	['odt', 'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.text', 'ODF 문서'],
	['ods', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.spreadsheet', 'ODF 스프레드시트'],
	['odp', 'application/vnd.oasis.opendocument.presentation', 'application/vnd.oasis.opendocument.presentation', 'application/vnd.oasis.opendocument.presentation', 'application/vnd.oasis.opendocument.presentation', 'ODF 발표'],
	['rtf', 'application/rtf', 'application/rtf', 'application/rtf', 'application/rtf', 'RTF'],
	['epub', 'application/epub+zip', null, 'application/epub+zip', 'application/epub+zip', 'EPUB 전자책'],
	['hwp', 'application/x-hwp', null, null, null, '한글 문서 (한컴은 application/haansofthwp 도 씀)'],
	['hwpx', 'application/vnd.hancom.hwpx', null, null, null, '한글 HWPX 문서'],
	['wasm', 'application/wasm', 'application/wasm', 'application/wasm', 'application/wasm', 'WebAssembly (이 형식이어야 instantiateStreaming 이 됨)'],
	['webmanifest', 'application/manifest+json', null, null, null, '웹 앱 매니페스트'],
	['manifest', 'application/manifest+json', null, null, null, '웹 앱 매니페스트'],
	['appcache', 'text/cache-manifest', null, 'text/cache-manifest', 'text/cache-manifest', '옛 AppCache'],
	['ics', 'text/calendar', null, 'text/calendar', 'text/calendar', '일정'],
	['vcf', 'text/vcard', null, 'text/x-vcard', 'text/x-vcard', '연락처'],
	['eml', 'message/rfc822', null, 'message/rfc822', 'message/rfc822', '메일'],
	['mht', 'multipart/related', null, null, null, '웹 보관 파일'],
	['pem', 'application/x-pem-file', 'application/x-x509-ca-cert', null, null, 'PEM (인증서·키)'],
	['crt', 'application/x-x509-ca-cert', 'application/x-x509-ca-cert', 'application/x-x509-ca-cert', 'application/x-x509-ca-cert', '인증서'],
	['cer', 'application/pkix-cert', null, 'application/pkix-cert', 'application/pkix-cert', '인증서 (DER)'],
	['der', 'application/x-x509-ca-cert', 'application/x-x509-ca-cert', 'application/x-x509-ca-cert', 'application/x-x509-ca-cert', '인증서 (DER)'],
	['p12', 'application/x-pkcs12', null, 'application/x-pkcs12', 'application/x-pkcs12', 'PKCS#12 키 저장소'],
	['pfx', 'application/x-pkcs12', null, 'application/x-pkcs12', 'application/x-pkcs12', 'PKCS#12 키 저장소'],
	['key', 'application/x-pem-file', null, null, null, '개인 키 (공개 경로에 두면 안 됨)'],
	['csr', 'application/pkcs10', null, null, null, '인증서 서명 요청'],
	['sh', 'application/x-sh', null, 'application/x-sh', 'application/x-sh', '셸 스크립트'],
	['bat', 'application/x-msdownload', null, 'application/x-msdownload', 'application/x-msdownload', 'Windows 배치'],
	['ps1', 'text/plain', null, null, null, 'PowerShell'],
	['py', 'text/x-python', null, null, null, 'Python'],
	['java', 'text/x-java-source', null, 'text/x-java-source', 'text/x-java-source', 'Java 소스'],
	['kt', 'text/x-kotlin', null, null, null, 'Kotlin 소스'],
	['class', 'application/java-vm', null, 'application/java', 'application/java-vm', 'Java 클래스'],
	['sql', 'application/sql', null, 'application/x-sql', 'application/x-sql', 'SQL (RFC 6922)'],
	['graphql', 'application/graphql', null, null, null, 'GraphQL'],
	['proto', 'text/plain', null, null, null, 'Protocol Buffers 정의'],
];
export const MIME: MimeRow[] = R.map(([ext, std, nginx, tomcat, spring, desc]) => ({ ext, std, nginx, tomcat, spring, desc }));

/** 서버마다 다르거나 빠진 것에 대한 알림과 고치는 설정 */
export function mimeNotes(r: MimeRow): string[] {
	const out: string[] = [];
	if (!r.nginx) out.push(`nginx 기본 mime.types 에 없어 default_type(보통 application/octet-stream)으로 나갑니다 → http { types { ${r.std} ${r.ext}; } } 또는 include 뒤에 추가`);
	if (!r.tomcat) out.push(`Spring Boot 내장 Tomcat 에 없음 → server.mime-mappings.${r.ext}=${r.std} (Boot 3.3+)`);
	const vals = [r.nginx, r.tomcat, r.spring].filter((x): x is string => !!x);
	if (new Set(vals).size > 1) out.push(`서버마다 다릅니다: ${[...new Set(vals)].join(' · ')}`);
	if (r.ext === 'js' && r.nginx === 'application/javascript') out.push('application/javascript 는 옛 표기지만 브라우저는 둘 다 스크립트로 받습니다');
	if (r.ext === 'mjs' && !r.nginx) out.push('<script type="module"> 은 JavaScript MIME 이 아니면 막힙니다 ("Failed to load module script")');
	if (r.ext === 'wasm') out.push('WebAssembly.instantiateStreaming 은 application/wasm 이 아니면 실패합니다');
	if (r.ext === 'key' || r.ext === 'pem' || r.ext === 'p12' || r.ext === 'pfx') out.push('키 파일을 정적 경로에 두면 그대로 내려받힙니다');
	return out;
}

/** "a.tar.gz", ".JS", "text/html; charset=UTF-8" → 해당하는 행 */
export function searchMime(q: string): MimeRow[] {
	const t = q.trim().toLowerCase();
	if (!t) return MIME;
	const type = t.split(';')[0].trim();
	if (/^(text|image|audio|video|application|font|model|multipart|message)\/[\w.+-]*$/.test(type)) return MIME.filter((r) => [r.std, r.nginx, r.tomcat, r.spring].some((v) => v === type) || r.std.includes(type));
	const ext = t.replace(/^.*\//, '').replace(/^\*?\./, '');
	const full = MIME.filter((r) => ext === r.ext || ext.endsWith('.' + r.ext));
	// 파일 이름이면 가장 긴 확장자 하나 (a.tar.gz → gz)
	if (full.length) return [full.sort((a, b) => b.ext.length - a.ext.length)[0]];
	return MIME.filter((r) => r.ext.includes(ext) || r.desc.toLowerCase().includes(t) || r.std.includes(t));
}

/** Content-Type 헤더 값 읽기: 형식, 매개변수, 흔한 실수 */
export function parseContentType(v: string): { type: string; params: Record<string, string>; notes: string[] } | null {
	const m = /^\s*([\w.+-]+\/[\w.+-]+)\s*(;.*)?$/.exec(v.replace(/^content-type\s*:\s*/i, ''));
	if (!m) return null;
	const params: Record<string, string> = {};
	for (const p of (m[2] ?? '').split(';').slice(1)) {
		const i = p.indexOf('=');
		if (i > 0) params[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
	}
	const type = m[1].toLowerCase();
	const notes: string[] = [];
	if (type.startsWith('text/') && !params.charset) notes.push('text/* 인데 charset 이 없어 브라우저가 문자 집합을 짐작합니다 (한글이 깨질 수 있음): ; charset=UTF-8');
	if (type === 'application/json' && params.charset && params.charset.toLowerCase() !== 'utf-8') notes.push('JSON 은 UTF-8 이 표준이라 charset 은 무시됩니다 (RFC 8259)');
	if (type === 'multipart/form-data' && !params.boundary) notes.push('multipart/form-data 에 boundary 가 없습니다: 직접 헤더를 넣지 말고 HTTP 클라이언트가 만들게 두세요');
	if (type === 'application/x-www-form-urlencoded' && params.charset) notes.push('application/x-www-form-urlencoded 에는 charset 매개변수가 정의돼 있지 않습니다 (서버 설정을 따름)');
	return { type, params, notes };
}
