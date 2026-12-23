const { readFileSync } = require("node:fs");
const db = require("../config/db");

// The original three tables may already exist. DDL is resumable even when MySQL
// commits it implicitly. Backfill and the completion marker share a transaction.
async function migrate() {
  const connection = await db.getConnection();
  const lock =
    "planner_v2_" +
    require("node:crypto").createHash("sha256").update(process.env.DB_NAME).digest("hex").slice(0, 32);
  let acquired = false;
  try {
    const [[result]] = await connection.execute("SELECT GET_LOCK(?,20) AS acquired", [lock]);
    acquired = result.acquired === 1;
    if (!acquired) throw Error("스키마 잠금을 얻지 못했습니다.");
    const script = readFileSync(require.resolve("../schema.sql"), "utf8");
    for (const sql of script.split(";").filter((x) => x.trim())) await connection.query(sql);
    const [complete] = await connection.query("SELECT version FROM planner_migrations WHERE version=2");
    // meeting_changes is additive. A v2 database already has valid term links.
    if (complete.length) {
      await connection.query("INSERT IGNORE INTO planner_migrations(version) VALUES(3)");
      return;
    }
    const updates = {
      users: {
        timezone: "VARCHAR(64) NOT NULL DEFAULT 'Asia/Seoul'",
        active_term_id: "INT",
        auth_version: "INT NOT NULL DEFAULT 1",
      },
      courses: {
        term_id: "INT",
        color: "VARCHAR(16) NOT NULL DEFAULT 'mint'",
        version: "INT NOT NULL DEFAULT 1",
      },
      tasks: { term_id: "INT", due_time: "TIME", removed_at: "DATETIME", version: "INT NOT NULL DEFAULT 1" },
    };
    for (const [table, cols] of Object.entries(updates)) {
      const [existing] = await connection.query("SHOW COLUMNS FROM " + table);
      for (const [column, type] of Object.entries(cols)) {
        if (!existing.some((x) => x.Field === column))
          await connection.query("ALTER TABLE " + table + " ADD COLUMN " + column + " " + type);
      }
    }
    for (const [table, name, fields] of [
      ["courses", "by_term", "user_id,term_id"],
      ["tasks", "by_deadline", "user_id,term_id,removed_at,status,due_date"],
    ]) {
      const [indexes] = await connection.query("SHOW INDEX FROM " + table);
      if (!indexes.some((idx) => idx.Key_name === name))
        await connection.query("ALTER TABLE " + table + " ADD KEY " + name + " (" + fields + ")");
    }
    await connection.beginTransaction();
    await connection.query(
      "INSERT INTO terms(user_id,name) SELECT id,'기본 학기' FROM users WHERE active_term_id IS NULL",
    );
    await connection.query(
      "UPDATE users u JOIN terms t ON u.id=t.user_id AND t.name='기본 학기' SET u.active_term_id=t.id WHERE u.active_term_id IS NULL",
    );
    await connection.query(
      "UPDATE courses c JOIN users u ON u.id=c.user_id SET c.term_id=u.active_term_id WHERE c.term_id IS NULL",
    );
    await connection.query(
      "UPDATE tasks t JOIN users u ON u.id=t.user_id SET t.term_id=u.active_term_id,t.updated_at=t.updated_at WHERE t.term_id IS NULL",
    );
    await connection.query(
      "INSERT INTO meetings(course_id,day_of_week,start_time,end_time) SELECT c.id,c.day_of_week,c.start_time,c.end_time FROM courses c WHERE c.day_of_week BETWEEN 0 AND 6 AND c.start_time>= '00:00' AND c.end_time<='23:59:59' AND c.start_time<c.end_time AND NOT EXISTS(SELECT 1 FROM meetings m WHERE m.course_id=c.id)",
    );
    await connection.query("INSERT INTO planner_migrations(version) VALUES(2),(3)");
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    if (acquired) await connection.execute("SELECT RELEASE_LOCK(?)", [lock]);
    connection.release();
  }
}
module.exports = migrate;
if (require.main === module)
  migrate()
    .then(() => console.log("스키마 v3 확인 완료"))
    .catch((e) => {
      console.error("이전 실패", e.code || e.message);
      process.exitCode = 1;
    })
    .finally(() => db.end());
