import { describe, it, expect } from 'vitest';
import { parseDdl } from '../../src/lib/ddl.ts';
import { toErd } from '../../src/lib/erd.ts';

const DDL = `
CREATE TABLE team (id BIGINT PRIMARY KEY, name VARCHAR(50) NOT NULL COMMENT '팀 "이름"');
CREATE TABLE users (
  id BIGINT NOT NULL AUTO_INCREMENT,
  email VARCHAR(255) NOT NULL,
  team_id BIGINT,
  price DECIMAL(10,2),
  created_at TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY (id),
  UNIQUE KEY uk_email (email),
  CONSTRAINT fk_team FOREIGN KEY (team_id) REFERENCES team (id)
) COMMENT='회원';
CREATE TABLE profile (user_id BIGINT NOT NULL PRIMARY KEY REFERENCES users(id), bio TEXT);
CREATE TABLE order_item (
  order_id BIGINT NOT NULL, line_no INT NOT NULL, user_id BIGINT NOT NULL,
  PRIMARY KEY (order_id, line_no),
  FOREIGN KEY (order_id) REFERENCES orders (id),
  FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE TABLE "sales"."2024 report" (id INT PRIMARY KEY);
`;

describe('DDL → Mermaid erDiagram', () => {
	const { tables } = parseDdl(DDL);
	const erd = toErd(tables);
	it('엔티티·컬럼·키·설명', () => {
		expect(erd).toMatch(/^erDiagram\n/);
		expect(erd).toContain('    users["users (회원)"] {');
		expect(erd).toContain('        BIGINT id PK');
		expect(erd).toContain('        VARCHAR(255) email UK');
		expect(erd).toContain('        BIGINT team_id FK "null"');
		expect(erd).toContain('        DECIMAL(10,2) price "null"');
		expect(erd).toMatch(/TIMESTAMP_WITH_TIME_ZONE created_at/);
		expect(erd).toContain(`VARCHAR(50) name "팀 이름"`);
	});
	it('관계: 선택(|o)·필수(||), 1:N(o{)·1:1(o|), 식별(--)·비식별(..)', () => {
		expect(erd).toContain('    team |o..o{ users : "team_id"');
		expect(erd).toContain('    users ||--o| profile : "user_id"');
		expect(erd).toContain('    orders ||--o{ order_item : "order_id"');
		expect(erd).toContain('    users ||..o{ order_item : "user_id"');
	});
	it('이름에 쓸 수 없는 글자는 바꾸고 원래 이름은 라벨로', () => {
		expect(erd).toContain('    sales_2024_report["sales.2024 report"] {');
	});
	it('키만, 컬럼 없이, 가로', () => {
		const k = toErd(tables, { columns: 'keys', types: true, comments: false, direction: 'LR' });
		expect(k).toMatch(/^erDiagram\n {4}direction LR\n/);
		expect(k).not.toContain('email');
		expect(k).toContain('BIGINT team_id FK\n');
		const n = toErd(tables, { columns: 'none', types: false, comments: false, direction: 'TB' });
		expect(n).toContain('    team {\n    }');
	});
});
