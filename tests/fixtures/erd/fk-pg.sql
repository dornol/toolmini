-- 외래 키마다: 자식·부모 테이블, 컬럼, 모두 NOT NULL 인가, 같은 컬럼 집합의 PK·UNIQUE(제약·유일 인덱스)가 있나, PK 에 들어가나
SELECT json_agg(r ORDER BY r.child, r.cols) FROM (
  SELECT cn.nspname || '.' || c.relname AS child, pn.nspname || '.' || p.relname AS parent,
    (SELECT string_agg(a.attname, ',' ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(k.conkey)) AS cols,
    (SELECT bool_and(a.attnotnull) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(k.conkey)) AS required,
    EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique AND (SELECT array_agg(x ORDER BY x) FROM unnest(i.indkey) x) = (SELECT array_agg(x ORDER BY x) FROM unnest(k.conkey) x)) AS unique,
    EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND k.conkey <@ i.indkey::smallint[]) AS identifying
  FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace cn ON cn.oid = c.relnamespace
  JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace pn ON pn.oid = p.relnamespace
  WHERE k.contype = 'f') r;
