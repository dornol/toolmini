/**
 * 작은 엑셀(xlsx) 쓰기: 시트마다 행 목록 → zip(zip.ts 의 writeZip) 안의 SpreadsheetML.
 * CSV 와 달리 칸의 형식을 정할 수 있다: 글은 글(inlineStr)로 저장해 엑셀·LibreOffice 가 2.10 을 2.1 로, 2099-01-05 를 날짜로,
 * =… 를 수식으로 바꾸지 않는다. 숫자로 둘 칸만 number 로 넣는다.
 * 첫 줄은 굵게·틀 고정·자동 필터. 정답 확인: tests/fixtures/vuln/make-export.sh (openpyxl·LibreOffice 가 연 셀)
 */
import { writeZip } from './zip';

export type XCell = string | number | null | undefined;
export type XSheet = { name: string; rows: XCell[][]; /** 칸 너비 (글자 수) */ widths?: number[] };

// XML 1.0 에 넣을 수 없는 제어 문자는 뺀다 (탭·줄바꿈 빼고)
// eslint-disable-next-line no-control-regex
const BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (s: string) => s.replace(BAD, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A, B, …, Z, AA … (0 부터) */
export function colName(i: number): string {
	let s = '';
	for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	return s;
}

/** 시트 이름: 31자, []:*?/\ 는 엑셀이 받지 않는다 */
export const sheetName = (s: string) => s.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet';

function sheetXml(s: XSheet): string {
	const width = Math.max(1, ...s.rows.map((r) => r.length));
	const cols = s.widths?.length ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
	const rows = s.rows
		.map((r, ri) => {
			const cells = r
				.map((v, ci) => {
					const ref = `${colName(ci)}${ri + 1}`;
					const st = ri === 0 ? ' s="1"' : '';
					if (v == null || v === '') return ri === 0 ? `<c r="${ref}"${st}/>` : '';
					if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${st}><v>${v}</v></c>`;
					return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
				})
				.join('');
			return `<row r="${ri + 1}">${cells}</row>`;
		})
		.join('');
	const last = `${colName(width - 1)}${Math.max(1, s.rows.length)}`;
	const freeze = s.rows.length > 1 ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '';
	const filter = s.rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : '';
	return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/>${freeze}${cols}<sheetData>${rows}</sheetData>${filter}</worksheet>`;
}

const STYLES =
	'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
	'<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
	'<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
	'<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
	'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
	'<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
	'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** 시트들 → .xlsx 바이트 */
export async function xlsx(sheets: XSheet[], date = new Date()): Promise<Uint8Array> {
	const names = sheets.map((s) => sheetName(s.name));
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
	return writeZip(
		[
			{
				name: '[Content_Types].xml',
				data:
					head +
					'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
					'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
					sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
					'</Types>'
			},
			{
				name: '_rels/.rels',
				data:
					head +
					'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
			},
			{
				name: 'xl/workbook.xml',
				data:
					head +
					'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
					names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
					'</sheets>' +
					// 자동 필터는 숨은 이름(_FilterDatabase)이 있어야 엑셀이 필터로 안다
					`<definedNames>${sheets
						.map((s, i) =>
							s.rows.length > 1
								? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i]).replace(/'/g, "''")}'!$A$1:$${colName(Math.max(1, ...s.rows.map((r) => r.length)) - 1)}$${s.rows.length}</definedName>`
								: ''
						)
						.join('')}</definedNames></workbook>`.replace('<definedNames></definedNames>', '')
			},
			{
				name: 'xl/_rels/workbook.xml.rels',
				data:
					head +
					'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
					sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
					`<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
			},
			{ name: 'xl/styles.xml', data: STYLES },
			...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }))
		],
		date
	);
}
