// Use the exact download representation for the bulk-save size check.
const maxTasks = 2000;
const maxCourses = 100;
const maxBytes = 4 * 1024 * 1024;

function termFile({ term, courses, tasks, timezone }) {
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

module.exports = { termFile, maxTasks, maxCourses, maxBytes };
