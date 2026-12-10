CREATE TABLE customer (id serial PRIMARY KEY, name text, city text, created_at timestamp);
CREATE TABLE product (id serial PRIMARY KEY, name text, category text, price int);
CREATE TABLE orders (id serial PRIMARY KEY, customer_id int REFERENCES customer(id), status text, created_at timestamp, total int);
CREATE TABLE order_item (id serial PRIMARY KEY, order_id int, product_id int, qty int);
INSERT INTO customer (name, city, created_at) SELECT 'c'||g, (ARRAY['서울','부산','대구','인천','광주'])[1+g%5], now() - (g||' minutes')::interval FROM generate_series(1,20000) g;
INSERT INTO product (name, category, price) SELECT 'p'||g, 'cat'||(g%50), 1000+g%9000 FROM generate_series(1,2000) g;
INSERT INTO orders (customer_id, status, created_at, total) SELECT 1+g%20000, (ARRAY['PAID','SHIPPED','DONE','CANCEL'])[1+g%4], now() - (g||' seconds')::interval, g%100000 FROM generate_series(1,200000) g;
INSERT INTO order_item (order_id, product_id, qty) SELECT 1+g%200000, 1+g%2000, 1+g%5 FROM generate_series(1,500000) g;
CREATE INDEX ON orders(created_at);
ANALYZE;
-- 통계를 틀리게: 대량 삽입 뒤 ANALYZE 안 함
CREATE TABLE event_log (id bigserial, kind text, at timestamp);
ALTER TABLE event_log SET (autovacuum_enabled = false);
INSERT INTO event_log (kind, at) VALUES ('x', now());
ANALYZE event_log;
INSERT INTO event_log (kind, at) SELECT 'k'||(g%10), now() FROM generate_series(1,300000) g;
