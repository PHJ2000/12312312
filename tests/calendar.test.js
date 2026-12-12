const test = require("node:test");
const assert = require("node:assert/strict");
const { calendar, fold } = require("../services/calendar");
const { today } = require("../services/plan");
const { timetable } = require("../services/schedule");
const course = {
  id: 3,
  name: "캡스톤, 설계; 실습",
  version: 2,
  meetings: [{ day_of_week: 1, start_time: "10:00:00", end_time: "11:00:00", room: "가동\n301호" }],
};
test("여름 시간 변경 주에도 수업은 같은 현지 시각으로 내보낸다", () => {
  const term = { starts_on: "2026-03-02", ends_on: "2026-03-09" };
  const tasks = [
    { id: 2, title: "보고서", due_date: "2026-03-20", status: "pending", version: 1 },
    { status: "done", due_date: "2026-03-19" },
  ];
  const result = calendar(term, [course], tasks, today("America/New_York"));
  assert.match(result, /DTSTART:20260302T150000Z/);
  assert.match(result, /DTSTART:20260309T140000Z/);
  assert.match(result, /DTSTART;VALUE=DATE:20260320/);
  assert(result.includes("SUMMARY:캡스톤\\, 설계\\; 실습"));
  assert(result.includes("LOCATION:가동\\n301호"));
  assert.equal(result.match(/BEGIN:VEVENT/g).length, 3);
});
test("긴 한글 줄은 75바이트 안에서 접고 원문을 복원할 수 있다", () => {
  const text = "SUMMARY:" + "교과목 😀".repeat(40);
  const result = fold(text).split("\r\n");
  assert(result.every((line) => Buffer.byteLength(line) <= 75));
  assert.equal(result.join("").replace(/^ /, "").length, text.length + result.length - 1);
  assert.equal(fold(text).replaceAll("\r\n ", ""), text);
});
test("주말 강의와 10분 단위 시간표", () => {
  const grid = timetable([
    { ...course, meetings: [{ day_of_week: 0, start_time: "08:05", end_time: "08:15" }] },
  ]);
  assert.equal(grid.days.at(-1), 0);
  assert(grid.periods[0].to > grid.periods[0].from);
});
