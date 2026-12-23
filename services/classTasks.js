const { DateTime } = require("luxon");
const { InputError, StaleEdit, available, getTask, localDate, number, time, version } = require("./plan");
const { maxCourses, maxTasks } = require("./termFile");
const { occurrences, wallTime, wallTimes } = require("./occurrences");

const maxDays = 16 * 7;
const utcDay = (date) => DateTime.fromISO(date, { zone: "utc" });

// Use the same occurrence index as the calendar. One assignment per actual class day.
function classTasks({ courses, tasks, term, timezone }, input) {
  if (number(input.term_id, "학기") !== term.id) throw new StaleEdit("학기가 바뀌었습니다. 다시 확인하세요.");
  const id = number(input.course_id, "강의");
  const course = courses.find((c) => c.id === id);
  if (!course) throw new InputError("이 학기에 있는 강의를 선택하세요.", 404);
  const from = localDate(input.from, true),
    to = localDate(input.to, true);
  const first = utcDay(from),
    length = utcDay(to).diff(first, "days").days + 1;
  if (length < 1 || length > maxDays || !available(term, from) || !available(term, to))
    throw new InputError("수업 기간을 학기 안에서 1~112일로 정하세요.");
  const daysBefore = number(input.days_before, "마감일 간격", 0, 7);
  const clock = time(input.due_time);
  const task = getTask({
    title: input.title,
    description: input.description,
    priority: input.priority,
    course_id: id,
  });
  const normalized = task.title.normalize();
  const duplicates = new Map();
  for (const prior of tasks) {
    if (prior.course_id !== id || prior.title.trim().normalize() !== normalized) continue;
    if (prior.removed_at && duplicates.has(prior.due_date)) continue;
    duplicates.set(prior.due_date, prior.removed_at ? "휴지통" : prior.status === "done" ? "완료" : "등록됨");
  }
  const calendar = occurrences([course]);
  const rows = [];
  for (let offset = 0; offset < length; offset++) {
    const day = first.plus({ days: offset });
    const date = day.toISODate();
    const lessons = calendar.on(date, day.weekday % 7).filter((item) => wallTimes(date, item, timezone));
    if (!lessons.length) continue;
    const due_date = localDate(day.minus({ days: daysBefore }).toISODate(), true);
    const due_time = clock || lessons[0].start_time.slice(0, 5);
    const gap = !wallTime(due_date, due_time, timezone);
    rows.push({
      date,
      due_date,
      due_time,
      start: lessons[0].start_time.slice(0, 5),
      lessons: lessons.length,
      moved: lessons.some((lesson) => lesson.new_date),
      blocked: gap ? "없는 현지 시각" : duplicates.get(due_date) || null,
    });
  }
  return {
    task,
    from,
    to,
    course: course.name,
    days_before: daysBefore,
    due_time: clock,
    timezone,
    version: course.version,
    rows,
  };
}

// Saving always rechecks the selected dates while holding the account lock.
function selectTasks(snapshot, input) {
  const plan = classTasks(snapshot, input);
  version(plan, input.version, true);
  if (input.timezone !== plan.timezone) throw new StaleEdit("시간대가 바뀌었습니다. 다시 확인하세요.");
  const dates = Array.isArray(input.selected) ? input.selected : input.selected ? [input.selected] : [];
  const selection = new Set(dates);
  if (!dates.length || dates.length !== selection.size || dates.length > maxDays)
    throw new InputError("등록할 수업일을 중복 없이 선택하세요.");
  const chosen = plan.rows.filter((row) => selection.has(row.date) && !row.blocked);
  if (chosen.length !== dates.length)
    throw new StaleEdit("수업일이나 기존 과제가 바뀌었습니다. 다시 확인하세요.");
  if (snapshot.courses.length > maxCourses)
    throw new InputError("이 학기의 강의가 복원 가능한 100개를 넘었습니다.");
  if (snapshot.tasks.length + chosen.length > maxTasks)
    throw new InputError("복원 가능한 학기당 과제 2,000건을 넘습니다. 휴지통도 포함됩니다.");
  return chosen.map(({ due_date, due_time }) => ({ ...plan.task, due_date, due_time }));
}

module.exports = { classTasks, selectTasks, maxDays };
