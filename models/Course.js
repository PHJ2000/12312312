const db = require("../config/db");
const User = require("./User");
const { InputError, number, overlaps, getCourse, weekdays, version } = require("../services/plan");

async function list(user, conn = db) {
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
  return id;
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
module.exports = { list, save, remove, persist };
