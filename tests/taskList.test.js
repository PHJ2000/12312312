const test = require("node:test");
const assert = require("node:assert/strict");
const { today, groupTasks, version, StaleEdit, InputError } = require("../services/plan");
const { taskList } = require("../services/taskList");
const { dashboard } = require("../services/schedule");

const now = today("Asia/Seoul", new Date("2026-12-31T15:17:00Z"));
const base = { title: "과제 A&B", course_id: 3, priority: 1, status: "pending", due_date: "2027-01-01" };
const rows = [
  { ...base, due_time: "00:16:59" },
  { ...base, due_time: "00:17:00" },
  { ...base, due_date: null },
  { ...base, due_date: "2027-01-07" },
  { ...base, due_date: "2027-01-08" },
  { ...base, status: "done" },
  { ...base, removed_at: "2027-01-01 00:10" },
].map((row, index) => Object.freeze({ id: index + 1, ...row }));
const ids = (items) => items.map((item) => item.id);

test("오늘, 7일, 지난 기한을 동시에 집계하고 완료와 휴지통은 구분한다", () => {
  const groups = groupTasks(rows, now);
  assert.deepEqual(ids(groups.pending), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids(groups.today), [1, 2]);
  assert.deepEqual(ids(groups.overdue), [1]);
  assert.deepEqual(ids(groups.week), [1, 2, 4]);
  assert.deepEqual(ids(groups.all), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ids(groups.done), [6]);
  assert.deepEqual(ids(groups.trash), [7]);
});

test("검색과 필터를 모든 탭과 복귀 경로에 동일하게 적용한다", () => {
  const all = [...rows, { ...base, course_id: 2 }, { ...base, priority: 2 }, { ...base, title: "다른 과제" }];
  const query = { view: "week", q: "a&B", course: "3", priority: "1" };
  const list = taskList(all, query, now);
  assert.deepEqual(ids(list.tasks), [1, 2, 4]);
  for (const tab of list.tabs) {
    const params = Object.fromEntries(new URL(tab.href, "https://example.org").searchParams);
    assert.deepEqual(params, { ...query, view: tab.key });
    assert.equal(taskList(all, params, now).tasks.length, tab.count);
    if (tab.key === list.view) assert.equal(list.backPath, tab.href);
  }
  assert.equal(taskList(rows, { view: "constructor" }, now).view, "pending");
  assert.throws(() => taskList(rows, { priority: "5" }, now), InputError);
});

test("다른 주를 열더라도 마감 집계는 학생의 오늘을 기준으로 한다", () => {
  const term = { starts_on: "2026-12-01", ends_on: "2027-01-31" };
  const view = dashboard(now, "2027-01-08", term, [], rows);
  assert.deepEqual(ids(view.focus.tasks), [5]);
  assert.deepEqual(ids(view.upcoming), [1, 2, 4]);
  assert.deepEqual(ids(view.missed), [1]);
  assert.equal(view.total, 6);
  assert.equal(view.done, 1);
});

test("다른 탭에서 저장한 편집 충돌은 시간표 중복과 같은 HTTP 상태라도 구별한다", () => {
  assert.throws(
    () => version({ version: 2 }, "1"),
    (err) => err instanceof StaleEdit && err instanceof InputError && err.status === 409,
  );
  assert.equal(new InputError("시간 중복", 409) instanceof StaleEdit, false);
});
