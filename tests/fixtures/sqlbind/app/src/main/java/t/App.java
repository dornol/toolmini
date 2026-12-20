package t;

import jakarta.persistence.EntityManager;
import java.math.BigDecimal;
import java.nio.file.*;
import java.sql.*;
import java.time.*;
import java.util.*;
import org.apache.ibatis.annotations.*;
import org.hibernate.query.NativeQuery;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * log  : 사례마다 같은 값을 MyBatis(id 1000+k)·JdbcTemplate(2000+k)·Hibernate 네이티브 쿼리(3000+k)로 t 에 넣는다. 로그는 Spring Boot 기본 형식으로 파일에.
 * check: /g/<db>.lit.sql(우리가 로그를 채운 SQL, 표 이름만 t_lit)을 Statement 로 실행하고 t 와 t_lit 을 열마다 비교해 /out/<db>.check.json 에 쓴다.
 * 값은 모두 지어낸 것.
 */
@SpringBootApplication
public class App implements CommandLineRunner {
    public static void main(String[] a) { SpringApplication.run(App.class, a); }

    @Mapper
    public interface Rows {
        @Insert("INSERT INTO t (id, src, s, n, l, b, d, ts, bin) VALUES (#{id}, #{src}, #{s,jdbcType=VARCHAR}, #{n,jdbcType=NUMERIC}, #{l,jdbcType=BIGINT}, #{b,jdbcType=BOOLEAN}, #{d,jdbcType=DATE}, #{ts,jdbcType=TIMESTAMP}, #{bin,jdbcType=VARBINARY})")
        void insert(Map<String, Object> row);
    }

    final JdbcTemplate jdbc; final Rows rows; final EntityManager em; final TransactionTemplate tx;
    App(JdbcTemplate jdbc, Rows rows, EntityManager em, TransactionTemplate tx) { this.jdbc = jdbc; this.rows = rows; this.em = em; this.tx = tx; }

    static final String COLS = "id, src, s, n, l, b, d, ts, bin";
    static byte[] bytes(int... v) { var b = new byte[v.length]; for (int i = 0; i < v.length; i++) b[i] = (byte) v[i]; return b; }

    /** 사례: s(String), n(BigDecimal·Double), l(Long·Integer), b(Boolean), d(LocalDate·java.sql.Date), ts(LocalDateTime·Timestamp), bin(byte[]) */
    static List<Object[]> cases() {
        var c = new ArrayList<Object[]>();
        c.add(new Object[] { "kim", new BigDecimal("1.5"), 1L, true, LocalDate.of(2024, 2, 29), LocalDateTime.of(2024, 1, 1, 10, 0), null });
        c.add(new Object[] { "O'Brien's ''x''", new BigDecimal("-0.0000000001"), Long.MIN_VALUE, false, LocalDate.of(1970, 1, 1), LocalDateTime.of(2024, 1, 1, 10, 0, 0, 123456000), bytes(0, 1, 255, 127, 128) });
        c.add(new Object[] { "C:\\temp\\new\\x \\' \\\\", new BigDecimal("12345678901234567890.0123456789"), Long.MAX_VALUE, null, null, null, new byte[0] });
        c.add(new Object[] { "한글 😀 é ß", new BigDecimal("1E+3"), 0L, true, LocalDate.of(9999, 12, 31), LocalDateTime.of(1999, 12, 31, 23, 59, 59, 999999000), null });
        c.add(new Object[] { "a\nb\tc ? -- x /* y */ $1 :name #z", BigDecimal.ZERO, null, false, LocalDate.of(2000, 1, 1), LocalDateTime.of(2024, 6, 30, 0, 0), null });
        c.add(new Object[] { "  space  ", 0.1d, 42, true, java.sql.Date.valueOf("2023-07-15"), Timestamp.valueOf("2023-07-15 08:09:10.5"), null });
        c.add(new Object[] { "50%_off [x] {\"a\":[1,2]}", -2.5e-7d, -7, null, LocalDate.of(1800, 1, 1), LocalDateTime.of(2024, 1, 1, 10, 0, 0, 500000000), bytes(222, 173, 190, 239) });
        c.add(new Object[] { "007", null, null, null, null, Timestamp.valueOf("2024-02-29 23:59:59"), null });
        c.add(new Object[] { "", null, null, null, null, null, null });
        c.add(new Object[] { null, new BigDecimal("100"), 9007199254740993L, false, LocalDate.of(2024, 12, 31), LocalDateTime.of(2024, 12, 31, 23, 59, 59), bytes(10, 13, 0, 39, 92) });
        return c;
    }

    static String db() { return System.getenv("DB"); }

    static String ddl(String table) {
        return switch (db()) {
            case "postgresql" -> "CREATE TABLE " + table + " (id int primary key, src varchar(10), s varchar(400), n numeric(30,10), l bigint, b boolean, d date, ts timestamp(6), bin bytea)";
            case "mysql", "mariadb" -> "CREATE TABLE " + table + " (id int primary key, src varchar(10), s varchar(400), n decimal(30,10), l bigint, b boolean, d date, ts datetime(6), bin varbinary(64)) DEFAULT CHARSET=utf8mb4";
            case "oracle" -> "CREATE TABLE " + table + " (id number(10) primary key, src varchar2(10), s varchar2(400 char), n number(30,10), l number(19), b number(1), d date, ts timestamp(6), bin raw(64))";
            case "sqlserver" -> "CREATE TABLE " + table + " (id int primary key, src varchar(10), s nvarchar(400), n decimal(30,10), l bigint, b bit, d date, ts datetime2(6), bin varbinary(64))";
            default -> throw new IllegalStateException(db());
        };
    }

    public void run(String... args) throws Exception {
        if ("log".equals(System.getenv("MODE"))) log(); else check();
    }

    void log() {
        jdbc.execute(ddl("t"));
        jdbc.execute(ddl("t_lit"));
        org.slf4j.LoggerFactory.getLogger("t.App").info("=== 시작");
        var cs = cases();
        for (int k = 0; k < cs.size(); k++) {
            var v = cs.get(k);
            var m = new LinkedHashMap<String, Object>();
            m.put("id", 1000 + k); m.put("src", "mybatis");
            String[] names = { "s", "n", "l", "b", "d", "ts", "bin" };
            for (int i = 0; i < 7; i++) m.put(names[i], v[i]);
            rows.insert(m);
            var args = new ArrayList<Object>(List.of(2000 + k, "jdbc"));
            // null 은 SQL 형식을 붙여 넘긴다 (SQL Server 는 형식 없는 null 을 nvarchar 로 보고 varbinary 열에 못 넣음)
            int[] sqlTypes = { Types.VARCHAR, Types.NUMERIC, Types.BIGINT, Types.BOOLEAN, Types.DATE, Types.TIMESTAMP, Types.VARBINARY };
            for (int i = 0; i < 7; i++) args.add(v[i] == null ? new org.springframework.jdbc.core.SqlParameterValue(sqlTypes[i], null) : v[i]);
            jdbc.update("INSERT INTO t (" + COLS + ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", args.toArray());
            final int kk = k;
            tx.executeWithoutResult(st -> {
                var q = (NativeQuery<?>) em.createNativeQuery("insert into t (" + COLS + ") values (?, ?, ?, ?, ?, ?, ?, ?, ?)");
                q.setParameter(1, 3000 + kk); q.setParameter(2, "hibernate");
                Class<?>[] types = { String.class, BigDecimal.class, Long.class, Boolean.class, LocalDate.class, LocalDateTime.class, byte[].class };
                for (int i = 0; i < 7; i++) {
                    if (v[i] == null) q.setParameter(i + 3, null, (Class) types[i]);
                    else q.setParameter(i + 3, v[i]);
                }
                q.executeUpdate();
            });
        }
        org.slf4j.LoggerFactory.getLogger("t.App").info("=== 끝");
    }

    static String norm(ResultSet r, int col) throws SQLException {
        Object o = r.getObject(col);
        if (o == null) return null;
        return switch (col) {
            case 4 -> r.getBigDecimal(col).stripTrailingZeros().toPlainString();
            case 5 -> String.valueOf(r.getLong(col));
            case 6 -> String.valueOf(r.getBoolean(col));
            case 7 -> r.getObject(col, LocalDate.class).toString();
            case 8 -> r.getObject(col, LocalDateTime.class).toString();
            case 9 -> HexFormat.of().formatHex(r.getBytes(col));
            default -> r.getString(col);
        };
    }

    Map<Integer, List<String>> read(String table) {
        var out = new TreeMap<Integer, List<String>>();
        jdbc.query("SELECT " + COLS + " FROM " + table + " ORDER BY id", (ResultSet r) -> {
            var row = new ArrayList<String>();
            for (int i = 2; i <= 9; i++) row.add(norm(r, i));
            out.put(r.getInt(1), row);
        });
        return out;
    }

    static String js(String s) {
        if (s == null) return "null";
        var b = new StringBuilder("\"");
        for (char ch : s.toCharArray()) {
            if (ch == '"' || ch == '\\') b.append('\\').append(ch);
            else if (ch < 0x20) b.append(String.format("\\u%04x", (int) ch));
            else b.append(ch);
        }
        return b.append('"').toString();
    }

    void check() throws Exception {
        var errors = new ArrayList<String>();
        for (var stmt : Files.readString(Path.of("/g/" + db() + ".lit.sql")).split("\n;;\n")) {
            if (stmt.isBlank()) continue;
            try { jdbc.execute(stmt); }
            catch (Exception e) {
                var msg = org.springframework.core.NestedExceptionUtils.getMostSpecificCause(e).getMessage();
                errors.add("{\"sql\": " + js(stmt) + ", \"error\": " + js(msg == null ? e.toString() : msg.split("\n")[0]) + "}");
            }
        }
        var a = read("t");
        var b = read("t_lit");
        String[] cols = { "src", "s", "n", "l", "b", "d", "ts", "bin" };
        var diffs = new ArrayList<String>();
        for (var e : a.entrySet()) {
            var lit = b.get(e.getKey());
            if (lit == null) { diffs.add("{\"id\": " + e.getKey() + ", \"missing\": true}"); continue; }
            for (int i = 0; i < cols.length; i++)
                if (!Objects.equals(e.getValue().get(i), lit.get(i)))
                    diffs.add("{\"id\": " + e.getKey() + ", \"col\": \"" + cols[i] + "\", \"jdbc\": " + js(e.getValue().get(i)) + ", \"literal\": " + js(lit.get(i)) + "}");
        }
        Files.writeString(Path.of("/out/" + db() + ".check.json"),
            "{\"rows\": " + a.size() + ", \"literalRows\": " + b.size() + ",\n \"errors\": [" + String.join(",\n  ", errors) + "],\n \"diffs\": [" + String.join(",\n  ", diffs) + "]}\n");
    }
}
