INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (1000, 'mybatis', 'kim', 1.5, 1, 1, DATE '2024-02-29', TIMESTAMP '2024-01-01 10:00:00', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (2000, 'jdbc', 'kim', 1.5, 1, 1, DATE '2024-02-29', TIMESTAMP '2024-01-01 10:00:00', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3000, 'hibernate', 'kim', 1.5, 1, 1, DATE '2024-02-29', TIMESTAMP '2024-01-01 10:00:00', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3001, 'hibernate', 'O''Brien''s ''''x''''', -1E-10, -9223372036854775808, 0, DATE '1970-01-01', TIMESTAMP '2024-01-01 10:00:00.123456', HEXTORAW('0001ff7f80'))
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3002, 'hibernate', 'C:\temp\new\x \'' \\', 12345678901234567890.0123456789, 9223372036854775807, NULL, NULL, NULL, HEXTORAW(''))
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (1003, 'mybatis', '한글 😀 é ß', 1E+3, 0, 1, DATE '9999-12-31', TIMESTAMP '1999-12-31 23:59:59.999999', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (2003, 'jdbc', '한글 😀 é ß', 1E+3, 0, 1, DATE '9999-12-31', TIMESTAMP '1999-12-31 23:59:59.999999', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3003, 'hibernate', '한글 😀 é ß', 1E+3, 0, 1, DATE '9999-12-31', TIMESTAMP '1999-12-31 23:59:59.999999', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (1004, 'mybatis', 'a
b	c ? -- x /* y */ $1 :name #z', 0, NULL, 0, DATE '2000-01-01', TIMESTAMP '2024-06-30 00:00:00', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (2004, 'jdbc', 'a
b	c ? -- x /* y */ $1 :name #z', 0, NULL, 0, DATE '2000-01-01', TIMESTAMP '2024-06-30 00:00:00', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3004, 'hibernate', 'a
b	c ? -- x /* y */ $1 :name #z', 0, NULL, 0, DATE '2000-01-01', TIMESTAMP '2024-06-30 00:00:00', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (1005, 'mybatis', '  space  ', 0.1, 42, 1, DATE '2023-07-15', TIMESTAMP '2023-07-15 08:09:10.5', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (2005, 'jdbc', '  space  ', 0.1, 42, 1, DATE '2023-07-15', TIMESTAMP '2023-07-15 08:09:10.5', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3005, 'hibernate', '  space  ', 0.1, 42, 1, DATE '2023-07-15', TIMESTAMP '2023-07-15 08:09:10.5', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3006, 'hibernate', '50%_off [x] {"a":[1,2]}', -2.5E-7, -7, NULL, DATE '1800-01-01', TIMESTAMP '2024-01-01 10:00:00.500', HEXTORAW('deadbeef'))
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (1007, 'mybatis', '007', NULL, NULL, NULL, NULL, TIMESTAMP '2024-02-29 23:59:59.0', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (2007, 'jdbc', '007', NULL, NULL, NULL, NULL, TIMESTAMP '2024-02-29 23:59:59.0', NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3007, 'hibernate', '007', NULL, NULL, NULL, NULL, TIMESTAMP '2024-02-29 23:59:59.0', NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (1008, 'mybatis', '', NULL, NULL, NULL, NULL, NULL, NULL)
;;
INSERT INTO t_lit (id, src, s, n, l, b, d, ts, bin) VALUES (2008, 'jdbc', '', NULL, NULL, NULL, NULL, NULL, NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3008, 'hibernate', '', NULL, NULL, NULL, NULL, NULL, NULL)
;;
insert into t_lit (id, src, s, n, l, b, d, ts, bin) values (3009, 'hibernate', NULL, 100, 9007199254740993, 0, DATE '2024-12-31', TIMESTAMP '2024-12-31 23:59:59', HEXTORAW('0a0d00275c'))
