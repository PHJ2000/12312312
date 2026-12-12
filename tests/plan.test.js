const test = require("node:test"),
  assert = require("node:assert/strict");
const { today, plan, getTask, dates, getCourse, overdue, getTerm, available } = require("../services/plan");
test("서버 기준 자정과 학생 현지 마감은 다를 수 있다", () => {
  const date = new Date("2026-12-31T15:00:00Z");
  assert.equal(today("Asia/Seoul", date).toISODate(), "2027-01-01");
  assert.equal(today("America/New_York", date).toISODate(), "2026-12-31");
});
test("7일 보기는 오늘부터 6일 후까지만 남긴다", () => {
  const now = today("Asia/Seoul", new Date("2026-12-30T02:00Z"));
  const tasks = Array.from({ length: 10 }, (_, i) => ({ due_date: now.plus({ days: i - 1 }).toISODate() }));
  assert.equal(plan(tasks, "week", now).length, 7);
  assert.equal(plan(tasks, "week", now).at(-1).due_date, "2027-01-05");
  tasks[1].due_time = "10:59:00";
  assert.equal(plan(tasks, "overdue", now).length, 2);
  assert(!overdue({ ...tasks[1], status: "done" }, now));
  assert(!overdue({ ...tasks[1], due_time: null }, now));
});
test("윤년과 반복 날짜를 검증한다", () => {
  assert.deepEqual(dates(getTask({ title: "과제", weeks: 2, due_date: "2028-02-29" })), [
    "2028-02-29",
    "2028-03-07",
  ]);
  for (const spec of [
    { weeks: 3 },
    { due_date: "2026-02-29" },
    { priority: "2.1" },
    { due_time: "26:00" },
    { course_id: 0 },
    { title: " " },
  ]) {
    assert.throws(() => getTask({ title: "과제", ...spec }));
  }
});
test("요일 미정과 인접 시간은 허용하고 구간 중복은 거부한다", () => {
  const name = "세미나";
  assert.equal(getCourse({ name }).meetings.length, 0);
  const sunday = { day_of_week: 0, start_time: "09:00", end_time: "10:00" };
  const next = { ...sunday, start_time: "10:00", end_time: "11:00" };
  assert.equal(getCourse({ name, meetings: [sunday, next] }).meetings.length, 2);
  assert.throws(() => getCourse({ name, meetings: [sunday, { ...next, start_time: "09:59" }] }));
  assert.throws(() => getCourse({ name, day_of_week: 1 }));
  assert.throws(() => getCourse({ name, ...next, end_time: "10:00" }));
});
test("학기 날짜 경계", () => {
  const term = getTerm({ name: "가을", starts_on: "2026-09-01", ends_on: "2026-12-18" });
  assert(!available(term, "2026-08-31"));
  assert(available(term, "2026-09-01"));
  assert(available(term, "2026-12-18"));
  assert(!available(term, "2026-12-19"));
  assert.throws(() => getTerm({ ...term, ends_on: "2027-12-01" }));
});
