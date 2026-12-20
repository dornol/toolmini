package t;

import java.nio.file.*;
import java.sql.*;
import java.util.*;

/**
 * 사용: Run <db> <mode>  (접속: 환경변수 URL·USER·PW)
 *  catalog  : DB 가 아는 키워드 목록 → /out/<db>.catalog.txt
 *  reserved : /g/candidates.txt 의 단어를 따옴표 없이 열 이름으로 써서 만들기·넣기·읽기 중 하나라도 실패하면 → /out/<db>.reserved.txt
 *  run      : /g/<db>.sql ("\n;;\n" 로 나눈 문장) 실행 후 csv_export 를 첫 열 순으로 읽어 → /out/<db>.rows.json
 */
public class Run {
	public static void main(String[] a) throws Exception {
		String db = a[0], mode = a[1];
		try (Connection c = DriverManager.getConnection(System.getenv("URL"), System.getenv("USER"), System.getenv("PW"))) {
			switch (mode) {
				case "catalog" -> catalog(c, db);
				case "reserved" -> reserved(c, db);
				case "run" -> run(c, db);
				default -> throw new IllegalArgumentException(mode);
			}
		}
	}

	static void catalog(Connection c, String db) throws Exception {
		String q = switch (db) {
			case "postgresql" -> "select word from pg_get_keywords()";
			case "mysql", "mariadb" -> "select word from information_schema.keywords";
			case "oracle" -> "select keyword from v$reserved_words";
			default -> null;
		};
		TreeSet<String> out = new TreeSet<>();
		if (q != null) try (Statement s = c.createStatement(); ResultSet r = s.executeQuery(q)) {
			while (r.next()) if (r.getString(1) != null) out.add(r.getString(1).toLowerCase(Locale.ROOT));
		}
		// JDBC 드라이버가 알려 주는 SQL 키워드도
		for (String w : c.getMetaData().getSQLKeywords().split(",")) if (!w.isBlank()) out.add(w.trim().toLowerCase(Locale.ROOT));
		Files.write(Path.of("/out/" + db + ".catalog.txt"), out);
	}

	static boolean ok(Connection c, String sql) {
		try (Statement s = c.createStatement()) {
			s.execute(sql);
			return true;
		} catch (SQLException e) {
			return false;
		}
	}

	static void reserved(Connection c, String db) throws Exception {
		List<String> words = Files.readAllLines(Path.of("/g/candidates.txt"));
		TreeSet<String> out = new TreeSet<>();
		ok(c, "DROP TABLE kw_probe");
		for (String w : words) {
			if (w.isBlank()) continue;
			boolean good = ok(c, "CREATE TABLE kw_probe (" + w + " INT)")
				&& ok(c, "INSERT INTO kw_probe (" + w + ") VALUES (1)")
				&& ok(c, "SELECT " + w + " FROM kw_probe WHERE " + w + " = 1 ORDER BY " + w);
			ok(c, "DROP TABLE kw_probe");
			// 표 이름으로도
			good = good && ok(c, "CREATE TABLE " + w + " (x INT)") && ok(c, "INSERT INTO " + w + " (x) VALUES (1)") && ok(c, "SELECT x FROM " + w);
			ok(c, "DROP TABLE " + w);
			if (!good) out.add(w);
		}
		Files.write(Path.of("/out/" + db + ".reserved.txt"), out);
	}

	static String js(String s) {
		if (s == null) return "null";
		StringBuilder b = new StringBuilder("\"");
		for (char ch : s.toCharArray()) {
			switch (ch) {
				case '"' -> b.append("\\\"");
				case '\\' -> b.append("\\\\");
				case '\n' -> b.append("\\n");
				case '\r' -> b.append("\\r");
				case '\t' -> b.append("\\t");
				default -> { if (ch < 0x20) b.append(String.format("\\u%04x", (int) ch)); else b.append(ch); }
			}
		}
		return b.append('"').toString();
	}

	static void run(Connection c, String db) throws Exception {
		String all = Files.readString(Path.of("/g/" + db + ".sql"));
		List<String> errors = new ArrayList<>();
		int n = 0;
		for (String stmt : all.split("\n;;\n")) {
			String sql = stmt.strip();
			if (sql.isEmpty()) continue;
			if (sql.endsWith(";")) sql = sql.substring(0, sql.length() - 1);
			n++;
			try (Statement s = c.createStatement()) {
				s.execute(sql);
			} catch (SQLException e) {
				errors.add(js("문장 " + n + ": " + e.getMessage().lines().findFirst().orElse("")));
			}
		}
		StringBuilder out = new StringBuilder("{\n \"statements\": " + n + ",\n \"errors\": [" + String.join(", ", errors) + "],\n");
		List<String> tables = Files.readAllLines(Path.of("/g/" + db + ".tables.txt")); // 이름 \t 이 DB 에서 쓸 표 이름
		out.append(" \"tables\": {");
		for (int t = 0; t < tables.size(); t++) {
			String[] tq = tables.get(t).split("\t");
			out.append(t == 0 ? "\n" : ",\n").append("  ").append(js(tq[0])).append(": ");
			try (Statement s = c.createStatement(); ResultSet r = s.executeQuery("SELECT * FROM " + tq[1] + " ORDER BY 1")) {
				ResultSetMetaData m = r.getMetaData();
				out.append("{\"columns\": [");
				for (int i = 1; i <= m.getColumnCount(); i++) out.append(i > 1 ? ", " : "").append(js(m.getColumnLabel(i) + " " + m.getColumnTypeName(i)));
				out.append("], \"rows\": [");
				boolean first = true;
				while (r.next()) {
					out.append(first ? "\n   [" : ",\n   [");
					first = false;
					for (int i = 1; i <= m.getColumnCount(); i++) {
						String v;
						int ty = m.getColumnType(i);
						if (ty == Types.CLOB || ty == Types.NCLOB) {
							Clob cl = r.getClob(i);
							v = cl == null ? null : cl.getSubString(1, (int) cl.length());
						} else if (ty == Types.DATE && db.equals("oracle") || ty == Types.TIMESTAMP) {
							Timestamp ts = r.getTimestamp(i);
							v = ts == null ? null : ts.toLocalDateTime().toString();
						} else v = r.getString(i);
						out.append(i > 1 ? ", " : "").append(js(v));
					}
					out.append("]");
				}
				out.append("]}");
			} catch (SQLException e) {
				out.append(js("읽기 실패: " + e.getMessage().lines().findFirst().orElse("")));
			}
		}
		out.append("\n }\n}\n");
		Files.writeString(Path.of("/out/" + db + ".rows.json"), out.toString());
	}
}
