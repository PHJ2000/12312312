const db = require("../config/db");
const User = require("./User");
const { termFile, maxBytes } = require("../services/termFile");
const { selectTasks } = require("../services/classTasks");
const Course = require("./Course");
const Task = require("./Task");
const { InputError, number } = require("../services/plan");

// Aggregate courses and tasks separately. Joining the raw rows together would
// multiply task counts by the number of meetings or courses in that term.
async function overview(user) {
  const [rows] = await db.execute(
    `SELECT term.id,term.name,term.starts_on,term.ends_on,
       COALESCE(c.courses,0) AS courses,COALESCE(t.pending,0) AS pending,
       COALESCE(t.completed,0) AS completed,COALESCE(t.trash,0) AS trash
     FROM terms term
     LEFT JOIN (
       SELECT term_id,COUNT(*) AS courses FROM courses WHERE user_id=? GROUP BY term_id
     ) c ON c.term_id=term.id
     LEFT JOIN (
       SELECT term_id,COUNT(CASE WHEN removed_at IS NULL AND status='pending' THEN 1 END) AS pending,
         COUNT(CASE WHEN removed_at IS NULL AND status='done' THEN 1 END) AS completed,
         COUNT(removed_at) AS trash
       FROM tasks WHERE user_id=? GROUP BY term_id
     ) t ON t.term_id=term.id
     WHERE term.user_id=? ORDER BY term.id DESC`,
    [user.id, user.id, user.id],
  );
  return rows;
}

// Read the label, courses and assignments for the exact term in the link.
// All mutations already take a write lock on the user's row in User.edit().
function contents(user, requested = user.active_term_id) {
  const id = number(requested, "학기");
  return db.transaction((tx) => read(tx, user, id));
}
async function read(tx, user, id) {
  const [[account]] = await tx.execute("SELECT timezone,auth_version FROM users WHERE id=? FOR SHARE", [
    user.id,
  ]);
  if (!account || account.auth_version !== user.auth_version) throw new InputError("다시 로그인하세요.", 401);
  const [[term]] = await tx.execute("SELECT id,name,starts_on,ends_on FROM terms WHERE id=? AND user_id=?", [
    id,
    user.id,
  ]);
  if (!term) throw new InputError("해당 학기를 찾을 수 없습니다.", 404);
  const scope = { id: user.id, active_term_id: id };
  const courses = await Course.list(scope, tx);
  const tasks = await Task.list(scope, tx);
  return { term, courses, tasks, timezone: account.timezone };
}

function addClassTasks(user, input) {
  return User.edit(user, input.term_id, async (tx) => {
    const snapshot = await read(tx, user, user.active_term_id);
    const tasks = selectTasks(snapshot, input);
    const ids = [];
    for (const task of tasks) ids.push(await Task.persist(tx, user, task));
    // IDs, SQL times and multi-byte notes all count. Roll back the entire batch
    // if the resulting download could not be opened by the restore form.
    const next = termFile({ ...snapshot, tasks: await Task.list(user, tx) });
    if (Buffer.byteLength(JSON.stringify(next)) > maxBytes)
      throw new InputError("학기 백업이 4MB를 넘습니다. 메모나 선택한 날짜 수를 줄이세요.");
    return ids;
  });
}

module.exports = { overview, contents, addClassTasks };
