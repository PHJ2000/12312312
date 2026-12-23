const db = require("../config/db");
const User = require("./User");
const { checkChanges, parseChange, originalKey } = require("../services/occurrences");
const { InputError, number, overlaps, getCourse, weekdays, version } = require("../services/plan");

async function list(user, conn) {
  if (!conn) return db.transaction((tx) => list(user, tx));
  const [rows] = await conn.execute(
    `SELECT c.id,c.user_id,c.term_id,c.name,c.professor,c.color,c.version,c.day_of_week AS legacy_day,
    c.start_time AS legacy_start,c.end_time AS legacy_end,m.id AS meeting_id,m.day_of_week,m.start_time,m.end_time,m.room
    FROM courses c LEFT JOIN meetings m ON m.course_id=c.id
    WHERE c.user_id=? AND c.term_id=? ORDER BY c.id,MOD(m.day_of_week+6,7),m.start_time`,
    [user.id, user.active_term_id],
  );
  const courses = new Map();
  for (const row of rows) {
    const {
      meeting_id,
      day_of_week,
      start_time,
      end_time,
      room,
      legacy_day,
      legacy_start,
      legacy_end,
      ...course
    } = row;
    if (!courses.has(course.id))
      courses.set(course.id, {
        ...course,
        day_of_week: day_of_week ?? legacy_day,
        start_time: start_time ?? legacy_start,
        end_time: end_time ?? legacy_end,
        meetings: [],
      });
    if (meeting_id) courses.get(row.id).meetings.push({ day_of_week, start_time, end_time, room });
  }
  const [changes] = await conn.execute(
    `SELECT x.* FROM meeting_changes x JOIN courses c ON c.id=x.course_id
     WHERE c.user_id=? AND c.term_id=? ORDER BY x.original_date,x.original_start`,
    [user.id, user.active_term_id],
  );
  for (const { course_id, ...change } of changes) {
    const course = courses.get(course_id);
    (course.changes ??= []).push(change);
  }
  return Array.from(courses.values());
}
function save(user, values, id = null) {
  const course = getCourse(values);
  if (id != null) id = number(id, "강의");
  return User.edit(user, values.term_id, async (tx) => {
    const classes = await list(user, tx);
    if (id)
      version(
        classes.find((c) => c.id === id),
        values.version,
        true,
      );
    for (const other of classes) {
      if (other.id === id) continue;
      for (const slot of course.meetings) {
        if (other.meetings.some((s) => overlaps(s, slot)))
          throw new InputError(
            weekdays[slot.day_of_week] + "요일 수업이 ‘" + other.name + "’ 시간과 겹칩니다.",
            409,
          );
      }
    }
    const previous = classes.find((c) => c.id === id);
    checkChanges([...classes.filter((c) => c.id !== id), { ...course, id, changes: previous?.changes }]);
    return persist(tx, user, course, id);
  });
}
async function persist(tx, user, course, id = null) {
  const first = course.meetings[0];
  const params = [
    course.name,
    course.professor,
    course.color,
    first?.day_of_week ?? null,
    first?.start_time ?? null,
    first?.end_time ?? null,
    user.id,
    user.active_term_id,
  ];
  if (!id) {
    const [result] = await tx.execute(
      "INSERT INTO courses(name,professor,color,day_of_week,start_time,end_time,user_id,term_id) VALUES(?,?,?,?,?,?,?,?)",
      params,
    );
    id = result.insertId;
  } else {
    await tx.execute(
      `UPDATE courses SET name=?,professor=?,color=?,day_of_week=?,start_time=?,end_time=?,version=version+1
       WHERE user_id=? AND term_id=? AND id=?`,
      [...params, id],
    );
    await tx.execute("DELETE FROM meetings WHERE course_id=?", [id]);
  }
  for (const m of course.meetings) {
    await tx.execute(
      "INSERT INTO meetings(course_id,day_of_week,start_time,end_time,room) VALUES(?,?,?,?,?)",
      [id, m.day_of_week, m.start_time, m.end_time, m.room],
    );
  }
  if (course.changes?.length) await insertChanges(tx, id, course.changes);
  return id;
}

async function insertChanges(tx, id, changes) {
  for (let index = 0; index < changes.length; index += 200) {
    const batch = changes.slice(index, index + 200);
    const values = batch.flatMap((c) => [
      id,
      c.original_date,
      c.original_start,
      c.new_date,
      c.start_time,
      c.end_time,
      c.room,
    ]);
    await tx.execute(
      "INSERT INTO meeting_changes(course_id,original_date,original_start,new_date,start_time,end_time,room) VALUES " +
        batch.map(() => "(?,?,?,?,?,?,?)").join(","),
      values,
    );
  }
}

function change(user, id, input) {
  id = number(id, "강의");
  const termId = number(input.term_id, "학기");
  return User.edit(user, termId, async (tx) => {
    const courses = await list(user, tx);
    const course = courses.find((c) => c.id === id);
    version(course, input.version, true);
    const [[term]] = await tx.execute(
      "SELECT t.starts_on,t.ends_on,u.timezone FROM terms t JOIN users u ON u.id=t.user_id WHERE t.id=? AND t.user_id=?",
      [termId, user.id],
    );
    if (!["skip", "move", "reset"].includes(input.action)) throw new InputError("변경할 내용을 선택하세요.");
    const change = parseChange(
      course,
      term,
      input.action === "move"
        ? input
        : {
            original_date: input.original_date,
            original_start: input.original_start,
            new_date: null,
          },
      term.timezone,
    );
    if (input.action === "move" && !change.new_date) throw new InputError("보강일을 선택하세요.");
    const prior = course.changes || [];
    course.changes = prior.filter((item) => originalKey(item) !== originalKey(change));
    if (input.action === "reset" && prior.length === course.changes.length)
      throw new InputError("이미 정규 수업입니다.", 409);
    if (input.action !== "reset") course.changes.push(change);
    checkChanges(courses);
    await tx.execute(
      "DELETE FROM meeting_changes WHERE course_id=? AND original_date=? AND original_start=?",
      [id, change.original_date, change.original_start],
    );
    if (input.action !== "reset") await insertChanges(tx, id, [change]);
    await tx.execute("UPDATE courses SET version=version+1 WHERE id=?", [id]);
    return input.action === "move" ? change.new_date : change.original_date;
  });
}
function remove(user, id, values) {
  id = number(id, "강의");
  return User.edit(user, values.term_id, async (tx) => {
    const params = [user.id, user.active_term_id, id];
    const [[course]] = await tx.execute(
      "SELECT version FROM courses WHERE user_id=? AND term_id=? AND id=?",
      params,
    );
    version(course, values.version, true);
    await tx.execute(
      "UPDATE tasks SET course_id=NULL,version=version+1 WHERE user_id=? AND term_id=? AND course_id=?",
      params,
    );
    await tx.execute("DELETE FROM courses WHERE user_id=? AND term_id=? AND id=?", params);
  });
}
module.exports = { list, save, remove, persist, change };
