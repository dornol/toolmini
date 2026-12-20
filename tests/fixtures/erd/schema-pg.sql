-- ERD 관계 시험용 스키마 (PostgreSQL): 필수·선택, 1:1·1:N, 식별·비식별, 자기 참조, 복합 키, 다른 스키마, 한글 이름·따옴표 든 설명
CREATE SCHEMA sales;
CREATE TABLE dept (id bigint PRIMARY KEY, name varchar(50) NOT NULL);
COMMENT ON TABLE dept IS '부서 "본부" 포함';
CREATE TABLE emp (
  id bigint PRIMARY KEY,
  dept_id bigint NOT NULL REFERENCES dept(id),
  manager_id bigint REFERENCES emp(id),
  email varchar(255) NOT NULL UNIQUE,
  salary numeric(12, 2),
  hired_at timestamp with time zone
);
COMMENT ON COLUMN emp.salary IS '연봉 (원)';
CREATE TABLE emp_profile (emp_id bigint PRIMARY KEY REFERENCES emp(id), bio text);
CREATE TABLE account (id bigint PRIMARY KEY, emp_id bigint UNIQUE REFERENCES emp(id), login varchar(30) NOT NULL);
CREATE TABLE sales.orders (id bigint PRIMARY KEY, "order" integer NOT NULL, emp_id bigint REFERENCES emp(id));
CREATE TABLE sales.order_item (order_id bigint NOT NULL REFERENCES sales.orders(id), line_no int NOT NULL, qty int NOT NULL, PRIMARY KEY (order_id, line_no));
CREATE TABLE sales.shipment (id bigint PRIMARY KEY, order_id bigint NOT NULL, line_no int NOT NULL, FOREIGN KEY (order_id, line_no) REFERENCES sales.order_item(order_id, line_no));
CREATE TABLE project (id bigint PRIMARY KEY, title varchar(100));
CREATE TABLE assignment (emp_id bigint NOT NULL REFERENCES emp(id), project_id bigint NOT NULL REFERENCES project(id), role varchar(20), PRIMARY KEY (emp_id, project_id));
CREATE TABLE "고객" ("고객번호" bigint PRIMARY KEY, "담당자" bigint REFERENCES emp(id), "이름" varchar(40) NOT NULL);
CREATE TABLE badge (id bigint PRIMARY KEY, emp_id bigint NOT NULL, kind varchar(10) NOT NULL, CONSTRAINT badge_emp_kind UNIQUE (emp_id, kind), FOREIGN KEY (emp_id) REFERENCES emp(id));
CREATE TABLE seat (id bigint PRIMARY KEY, emp_id bigint NOT NULL REFERENCES emp(id));
CREATE UNIQUE INDEX seat_emp ON seat(emp_id);
