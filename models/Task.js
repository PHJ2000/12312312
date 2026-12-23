const db = require("../config/db");
const User = require("./User");
const { InputError, getTask, dates, version, number } = require("../services/plan");
async function list(user, conn = db) {
  const [rows] = await conn.execute(
    `SELECT t.*, c.name AS course_name,c.color
    FROM tasks t LEFT JOIN courses c ON c.id=t.course_id AND c.user_id=t.user_id AND c.term_id=t.term_id
    WHERE t.user_id=? AND t.term_id=?
    ORDER BY t.due_date IS NULL,t.due_date,t.due_time IS NULL,t.due_time,t.priority,t.id DESC`,
    [user.id, user.active_term_id],
  );
  return rows;
}
const keys = (user, id) => [user.id, user.active_term_id, number(id, "과제")];
async function one(conn, params) {
  const [[row]] = await conn.execute("SELECT * FROM tasks WHERE user_id=? AND term_id=? AND id=?", params);
  return row;
}
async function verifyCourse(tx, user, courseId) {
  if (courseId == null) return;
  const [[record]] = await tx.execute("SELECT id FROM courses WHERE user_id=? AND term_id=? AND id=?", [
    user.id,
    user.active_term_id,
    courseId,
  ]);
  if (!record) throw new InputError("이 학기에 등록된 강의를 선택하세요.");
}
// Callers have validated the course and hold the account lock.
async function persist(tx, user, task) {
  const [result] = await tx.execute(
    `INSERT INTO tasks(user_id,term_id,course_id,title,description,due_date,due_time,priority,status,removed_at)
     VALUES(?,?,?,?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(),NULL))`,
    [
      user.id,
      user.active_term_id,
      task.course_id,
      task.title,
      task.description,
      task.due_date,
      task.due_time,
      task.priority,
      task.status ?? "pending",
      task.in_trash ?? false,
    ],
  );
  return result.insertId;
}
function create(user, values) {
  const task = getTask(values);
  return User.edit(user, values.term_id, async (tx) => {
    await verifyCourse(tx, user, task.course_id);
    const ids = [];
    for (const date of dates(task)) ids.push(await persist(tx, user, { ...task, due_date: date }));
    return ids;
  });
}
function update(user, id, values) {
  const params = keys(user, id);
  return User.edit(user, values.term_id, async (tx) => {
    const existing = await one(tx, params);
    const onlyStatus = Object.keys(values).every((key) =>
      ["term_id", "version", "status", "_csrf", "back"].includes(key),
    );
    version(existing, values.version, !onlyStatus);
    if (existing.removed_at) throw new InputError("휴지통에서 복원 후 수정하세요.", 409);
    const status = values.status === undefined && !onlyStatus ? existing.status : values.status;
    if (!["pending", "done"].includes(status)) throw new InputError("완료 상태를 확인하세요.");
    if (onlyStatus) {
      await tx.execute("UPDATE tasks SET status=?,version=version+1 WHERE user_id=? AND term_id=? AND id=?", [
        status,
        ...params,
      ]);
      return existing.version + 1;
    }
    const task = getTask({ ...existing, ...values });
    if (task.weeks !== 1) throw new InputError("반복은 과제를 만들 때만 지정할 수 있습니다.");
    await verifyCourse(tx, user, task.course_id);
    await tx.execute(
      `UPDATE tasks SET title=?,description=?,course_id=?,due_date=?,due_time=?,priority=?,status=?,version=version+1
        WHERE user_id=? AND term_id=? AND id=?`,
      [
        task.title,
        task.description,
        task.course_id,
        task.due_date,
        task.due_time,
        task.priority,
        status,
        ...params,
      ],
    );
    return existing.version + 1;
  });
}
function move(user, id, values, action) {
  const params = keys(user, id);
  return User.edit(user, values.term_id, async (tx) => {
    const row = await one(tx, params);
    version(row, values.version, action !== "trash");
    if ((action === "trash") === Boolean(row.removed_at))
      throw new InputError("이미 처리한 과제입니다.", 409);
    if (action === "purge") {
      await tx.execute(
        "DELETE FROM tasks WHERE user_id=? AND term_id=? AND id=? AND removed_at IS NOT NULL",
        params,
      );
    } else {
      const change = action === "trash" ? "UTC_TIMESTAMP()" : "NULL";
      await tx.execute(
        "UPDATE tasks SET removed_at=" + change + ",version=version+1 WHERE user_id=? AND term_id=? AND id=?",
        params,
      );
    }
  });
}
module.exports = { list, one, persist, create, update, move };
