-- ERD 관계 시험용 스키마 (MySQL·MariaDB): schema-pg.sql 과 같은 관계 (MySQL 은 스키마가 DB 라 sales. 접두는 뺌)
CREATE TABLE dept (id bigint PRIMARY KEY, name varchar(50) NOT NULL) COMMENT='부서 "본부" 포함';
CREATE TABLE emp (
  id bigint PRIMARY KEY,
  dept_id bigint NOT NULL,
  manager_id bigint,
  email varchar(255) NOT NULL UNIQUE,
  salary decimal(12, 2) COMMENT '연봉 (원)',
  hired_at datetime(6),
  FOREIGN KEY (dept_id) REFERENCES dept(id),
  FOREIGN KEY (manager_id) REFERENCES emp(id)
);
CREATE TABLE emp_profile (emp_id bigint PRIMARY KEY, bio text, FOREIGN KEY (emp_id) REFERENCES emp(id));
CREATE TABLE account (id bigint PRIMARY KEY, emp_id bigint UNIQUE, login varchar(30) NOT NULL, FOREIGN KEY (emp_id) REFERENCES emp(id));
CREATE TABLE orders (id bigint PRIMARY KEY, `order` int NOT NULL, emp_id bigint, FOREIGN KEY (emp_id) REFERENCES emp(id));
CREATE TABLE order_item (order_id bigint NOT NULL, line_no int NOT NULL, qty int NOT NULL, PRIMARY KEY (order_id, line_no), FOREIGN KEY (order_id) REFERENCES orders(id));
CREATE TABLE shipment (id bigint PRIMARY KEY, order_id bigint NOT NULL, line_no int NOT NULL, FOREIGN KEY (order_id, line_no) REFERENCES order_item(order_id, line_no));
CREATE TABLE project (id bigint PRIMARY KEY, title varchar(100));
CREATE TABLE assignment (emp_id bigint NOT NULL, project_id bigint NOT NULL, role varchar(20), PRIMARY KEY (emp_id, project_id), FOREIGN KEY (emp_id) REFERENCES emp(id), FOREIGN KEY (project_id) REFERENCES project(id));
CREATE TABLE `고객` (`고객번호` bigint PRIMARY KEY, `담당자` bigint, `이름` varchar(40) NOT NULL, FOREIGN KEY (`담당자`) REFERENCES emp(id));
CREATE TABLE badge (id bigint PRIMARY KEY, emp_id bigint NOT NULL, kind varchar(10) NOT NULL, CONSTRAINT badge_emp_kind UNIQUE (emp_id, kind), FOREIGN KEY (emp_id) REFERENCES emp(id));
CREATE TABLE seat (id bigint PRIMARY KEY, emp_id bigint NOT NULL, FOREIGN KEY (emp_id) REFERENCES emp(id));
CREATE UNIQUE INDEX seat_emp ON seat(emp_id);
