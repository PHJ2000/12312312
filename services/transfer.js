// Persist only the validated academic content, with newly allocated IDs.
const User = require("../models/User"),
  Course = require("../models/Course"),
  Term = require("../models/Term");
const { number, text, getTerm, getTask, getCourse, InputError, overlaps } = require("./plan");

const { parseChange, checkChanges } = require("./occurrences");

async function snapshot(user, selection) {
  const { term, courses, tasks, timezone } = await Term.contents(user, selection.id);
  return {
    format: courses.some((c) => c.changes?.length) ? 2 : 1,
    timezone,
    term: { name: term.name, starts_on: term.starts_on, ends_on: term.ends_on },
    courses: courses.map(({ id, name, professor, color, meetings, changes }) => ({
      id,
      name,
      professor,
      color,
      meetings,
      ...(changes?.length ? { changes } : {}),
    })),
    tasks: tasks.map(
      ({ id, title, course_id, description, due_date, due_time, status, priority, removed_at }) => ({
        id,
        title,
        course_id,
        description,
        due_date,
        due_time,
        status,
        priority,
        in_trash: Boolean(removed_at),
      }),
    ),
  };
}
function validate(payload, zone) {
  const { data } = payload;
  if (
    !data ||
    ![1,2].includes(data.format) ||
    !data.term ||
    !Array.isArray(data.courses) ||
    !Array.isArray(data.tasks) ||
    data.courses.length > 100 ||
    data.tasks.length > 2000
  )
    throw new InputError("학기 파일의 형식과 개수를 확인하세요.");
  if (data.timezone !== zone) throw new InputError("먼저 계정 시간대를 내보낸 학기와 같게 맞추세요.");
  const name = text(payload.name, "새 학기 이름", 60, true);
  const term =
    data.term.starts_on === null && data.term.ends_on === null
      ? { name, starts_on: null, ends_on: null }
      : getTerm({ ...data.term, name });
  const ids = new Set(),
    slots = [];
  const courses = data.courses.map((row) => {
    if (!row || !Array.isArray(row.meetings)) throw new InputError("강의 정보가 올바르지 않습니다.");
    const id = number(row.id, "강의");
    if (ids.has(id)) throw new InputError("중복된 강의 번호가 있습니다.");
    ids.add(id);
    const course = getCourse(row);
    if (course.meetings.some((m) => slots.some((s) => overlaps(m, s))))
      throw new InputError("강의 시간이 겹칩니다.");
    slots.push(...course.meetings);
    if (row.changes !== undefined) {
      if (data.format !== 2 || !Array.isArray(row.changes)) throw new InputError("휴강·보강 파일 형식을 확인하세요.");
      course.changes = row.changes.map((change) => parseChange(course,term,change,zone));
    }
    return { id, ...course };
  });
  checkChanges(courses);
  const taskIds = new Set();
  const tasks = data.tasks.map((row) => {
    if (!row || !["pending", "done"].includes(row.status) || typeof row.in_trash !== "boolean")
      throw new InputError("과제 상태를 확인하세요.");
    const id = number(row.id, "과제");
    if (taskIds.has(id)) throw new InputError("중복된 과제 번호가 있습니다.");
    taskIds.add(id);
    const task = getTask(row);
    if (task.weeks !== 1 || (task.course_id && !ids.has(task.course_id)))
      throw new InputError("과제와 강의의 연결 정보를 확인하세요.");
    return { ...task, status: row.status, in_trash: row.in_trash };
  });
  return { term, courses, tasks };
}
async function restore(user, payload) {
  const { term, courses, tasks } = validate(payload, user.timezone);
  try {
    return await User.edit(user, payload.term_id, async (tx) => {
      const [result] = await tx.execute("INSERT INTO terms(user_id,name,starts_on,ends_on) VALUES(?,?,?,?)", [
        user.id,
        term.name,
        term.starts_on,
        term.ends_on,
      ]);
      const termId = result.insertId;
      const ids = new Map();
      for (const course of courses) {
        const newId = await Course.persist(tx, { ...user, active_term_id: termId }, course);
        ids.set(course.id, newId);
      }
      for (const task of tasks) {
        await tx.execute(
          `INSERT INTO tasks(user_id,term_id,course_id,title,description,due_date,due_time,priority,status,removed_at)
       VALUES(?,?,?,?,?,?,?,?,?,IF(?,UTC_TIMESTAMP(),NULL))`,
          [
            user.id,
            termId,
            ids.get(task.course_id) ?? null,
            task.title,
            task.description,
            task.due_date,
            task.due_time,
            task.priority,
            task.status,
            task.in_trash,
          ],
        );
      }
      await tx.execute("UPDATE users SET active_term_id=? WHERE id=?", [termId, user.id]);
      return { termId, courses: courses.length, tasks: tasks.length };
    });
  } catch (e) {
    if (e.code === "ER_DUP_ENTRY")
      throw new InputError("사용 중인 학기 이름입니다. 새 이름을 입력하세요.", 409);
    throw e;
  }
}
module.exports = { snapshot, restore, validate };
