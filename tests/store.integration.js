const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const db = require("../config/db");
const User = require("../models/User"),
  Course = require("../models/Course"),
  Task = require("../models/Task");
const { randomUUID } = require("node:crypto");
const ids = [];
if (process.env.PLANNER_TEST_DB !== "1" || !/(?:_test|_qa)$/.test(process.env.DB_NAME))
  throw Error("테스트 전용 데이터베이스가 필요합니다.");
async function student() {
  const id = await User.createUser({
    email: randomUUID() + "@example.org",
    name: "학생",
    passwordHash: "unusable",
    zone: "Asia/Seoul",
  });
  ids.push(id);
  return User.findById(id);
}
after(async () => {
  for (const id of ids)
    for (const table of ["tasks", "courses", "terms", "users"])
      await db.execute("DELETE FROM " + table + " WHERE " + (table === "users" ? "id" : "user_id") + "=?", [
        id,
      ]);
  await db.end();
});
const morning = { day_of_week: 1, start_time: "10:00", end_time: "11:00", room: "공학관 304" };
const bio = { name: "생물학", meetings: [morning, { ...morning, day_of_week: 3 }] };
test("학생별 강의 소유권과 수업 충돌을 분리한다", async () => {
  const a = await student(),
    b = await student();
  const results = await Promise.allSettled([Course.save(a, bio), Course.save(a, bio)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
  const id = results.find((r) => r.status === "fulfilled").value;
  assert.equal((await Course.list(a))[0].meetings.length, 2);
  await Course.save(b, bio);
  await assert.rejects(() => Course.remove(b, id, { version: 1 }), { status: 404 });
  await assert.rejects(() => Task.create(b, { title: "과제", course_id: id }), { status: 400 });
  await Course.save(a, { name: "화학", ...morning, start_time: "11:00", end_time: "13:00" });
  await assert.rejects(() => Course.save(a, { name: "역학", ...morning, day_of_week: 3 }), { status: 409 });
  await Course.save(a, { name: "물리학", version: 1 }, id);
  assert.equal((await Course.list(a))[0].meetings.length, 0);
});
test("과제 반복, 수정 경합, 휴지통 복구 및 강의 분리", async () => {
  const a = await student(),
    b = await student();
  const course_id = await Course.save(a, bio);
  const [id] = await Task.create(a, { title: "관찰일지", due_date: "2026-12-29", weeks: 3, course_id });
  const tasks = await Task.list(a);
  assert.equal(tasks[2].due_date, "2027-01-12");
  assert.equal(tasks[0].course_id, course_id);
  await assert.rejects(() => Task.update(b, id, { status: "done" }), { status: 404 });
  await assert.rejects(() => Task.move(b, id, {}, "trash"), { status: 404 });
  const result = await Promise.allSettled(
    ["done", "pending"].map((status) => Task.update(a, id, { status, version: 1 })),
  );
  assert.equal(result.filter((x) => x.status === "rejected" && x.reason.status === 409).length, 1);
  await Task.move(a, id, { version: 2 }, "trash");
  await assert.rejects(() => Task.update(a, id, { status: "pending" }), { status: 409 });
  await Task.move(a, id, { version: 3 }, "restore");
  await Course.remove(a, course_id, { version: 1 });
  assert((await Task.list(a)).every((t) => !t.course_id && !t.removed_at));
});
test("다른 학기 화면의 요청은 이전 목록을 변경하지 않는다", async () => {
  const a = await student();
  const [id] = await Task.create(a, { title: "전 학기" });
  await User.addTerm(a, { name: "봄", starts_on: "2027-03-01", ends_on: "2027-06-24" });
  const current = await User.findById(a.id);
  assert.equal((await Task.list(current)).length, 0);
  await assert.rejects(() => Task.create(a, { title: "중복" }), { status: 409 });
  await assert.rejects(() => Task.update(current, id, { status: "done" }), { status: 404 });
  await User.selectTerm(current, { selected: a.active_term_id });
  assert.equal((await Task.list(a)).length, 1);
});

test("학기 파일은 새 번호를 할당하며 원본과 휴지통을 유지한다", async () => {
  const { snapshot, restore } = require("../services/transfer");
  const user = await student();
  const course_id = await Course.save(user, bio);
  const [a, b] = await Task.create(user, { title: "독서 노트", weeks: 2, due_date: "2026-11-10", course_id });
  await Task.update(user, a, { status: "done" });
  await Task.move(user, b, { version: 1 }, "trash");
  const data = await snapshot(user, (await User.listTerms(user))[0]);
  assert(!JSON.stringify(data).includes("user_id"));
  const payload = { name: "복원한 학기", term_id: user.active_term_id, data };
  const invalid = structuredClone(payload);
  invalid.data.tasks[0].course_id = 9999999;
  await assert.rejects(() => restore(user, invalid), { status: 400 });
  assert.equal((await User.listTerms(user)).length, 1);
  await restore(user, payload);
  const fresh = await User.findById(user.id);
  const courses = await Course.list(fresh);
  const tasks = await Task.list(fresh);
  assert.notEqual(courses[0].id, course_id);
  assert.equal(tasks[0].course_id, courses[0].id);
  assert.equal(tasks[0].status, "done");
  assert(tasks[1].removed_at);
  await assert.rejects(() => restore(fresh, { ...payload, term_id: fresh.active_term_id }), { status: 409 });
  assert.equal((await User.listTerms(user)).length, 2);
});

test("휴강 자리의 보강과 복원 충돌, 두 탭 경합, 다른 학생의 변경을 구분한다", async () => {
  const user = await student(),
    other = await student();
  const term_id = user.active_term_id;
  const a = await Course.save(user, bio);
  const b = await Course.save(user, { name: "화학", ...morning, day_of_week: 2 });
  const original = { term_id, version: 1, original_date: "2026-03-02", original_start: "10:00" };
  const skip = { ...original, action: "skip" };
  const move = {
    ...original,
    original_date: "2026-03-03",
    new_date: "2026-03-02",
    action: "move",
    start_time: "10:00",
    end_time: "11:00",
    room: "실험관 'A'",
  };
  await assert.rejects(() => Course.change(other, a, { ...skip, term_id: other.active_term_id }), {
    status: 404,
  });
  await assert.rejects(() => Course.change(user, b, move), { status: 409 });
  const results = await Promise.allSettled([Course.change(user, a, skip), Course.change(user, a, skip)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(results.find((x) => x.status === "rejected").reason.status, 409);
  assert.equal(await Course.change(user, b, move), "2026-03-02");
  const reset = { ...original, action: "reset", version: 2 };
  await assert.rejects(() => Course.change(user, a, reset), { status: 409 });
  await assert.rejects(() => Course.save(user, { name: "옛 강의", version: 2 }, a), { status: 409 });
  await Course.change(user, b, { ...reset, original_date: "2026-03-03" });
  await Course.change(user, a, reset);
  assert.ok((await Course.list(user)).every((c) => !c.changes));
});

test("보강일과 연결된 강의를 한 번에 복원하고 잘못된 이전 형식·중복 회차는 거부한다", async () => {
  const { snapshot, restore } = require("../services/transfer");
  const user = await student(),
    id = await Course.save(user, bio);
  const term_id = user.active_term_id;
  const original = await snapshot(user, { id: term_id });
  assert.equal(original.format, 1);
  await Course.change(user, id, {
    term_id,
    version: 1,
    original_date: "2026-03-02",
    original_start: "10:00",
    action: "move",
    new_date: "2026-03-07",
    start_time: "09:00",
    end_time: "10:00",
    room: "교육관 '2'층",
  });
  await Course.change(user, id, {
    term_id,
    version: 2,
    original_date: "2026-03-04",
    original_start: "10:00",
    action: "skip",
  });
  const data = await snapshot(user, { id: term_id });
  assert.equal(data.format, 2);
  const payload = { name: "새 학기", term_id, data };
  await assert.rejects(() => restore(user, { ...payload, data: { ...data, format: 1 } }), { status: 400 });
  const duplicate = structuredClone(payload);
  duplicate.data.courses[0].changes.push(data.courses[0].changes[0]);
  await assert.rejects(() => restore(user, duplicate), { status: 400 });
  assert.equal((await User.listTerms(user)).length, 1);
  await restore(user, payload);
  const active = await User.findById(user.id);
  const [copy] = await Course.list(active);
  assert.notEqual(copy.id, id);
  assert.deepEqual(copy.changes, data.courses[0].changes);
  await assert.rejects(() => Course.change(active, copy.id, { term_id, version: 1, action: "reset" }), {
    status: 409,
  });
  await Course.remove(active, copy.id, { version: 1 });
  const [rows] = await db.execute("SELECT * FROM meeting_changes WHERE course_id=?", [copy.id]);
  assert.equal(rows.length, 0);
  assert.deepEqual(await snapshot(active, { id: term_id }), data);
});

test("수업일 과제 등록은 같은 요청 여섯 건 중 한 묶음만 반영하고 학기·시간대·강의 변경을 확인한다", async () => {
  const Term = require("../models/Term");
  const user = await student(),
    other = await student();
  const course_id = await Course.save(user, bio);
  const request = {
    title: "매회 제출",
    term_id: user.active_term_id,
    course_id,
    version: 1,
    timezone: user.timezone,
    from: "2027-03-01",
    to: "2027-03-10",
    days_before: 1,
    selected: ["2027-03-01", "2027-03-03"],
  };
  await assert.rejects(() => Term.addClassTasks(other, { ...request, term_id: other.active_term_id }), {
    status: 404,
  });
  const race = await Promise.allSettled(Array.from({ length: 6 }, () => Term.addClassTasks(user, request)));
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(race.filter((r) => r.reason?.status === 409).length, 5);
  await assert.rejects(
    () => Term.addClassTasks(user, { ...request, selected: ["2027-03-08", "2027-03-03"] }),
    { status: 409 },
  );
  const pending = { ...request, selected: ["2027-03-08", "2027-03-10"] };
  await Course.change(user, course_id, {
    term_id: user.active_term_id,
    version: 1,
    action: "skip",
    original_date: "2027-03-01",
    original_start: "10:00",
  });
  await assert.rejects(() => Term.addClassTasks(user, pending), { status: 409 });
  await User.saveProfile(user, { name: "가상 학생", timezone: "UTC" });
  await assert.rejects(() => Term.addClassTasks(user, { ...pending, version: 2 }), { status: 409 });
  assert.deepEqual(
    (await Task.list(user)).map((t) => t.due_date),
    ["2027-02-28", "2027-03-02"],
  );
  await User.addTerm(user, { name: "다음 학기", starts_on: "2027-09-01", ends_on: "2027-12-30" });
  await assert.rejects(() => Term.addClassTasks(user, { ...pending, version: 2, timezone: "UTC" }), {
    status: 409,
  });
  assert.equal((await Task.list(await User.findById(user.id))).length, 0);
});

test("수업일별 과제로 한글 메모를 복제할 때 백업이 4MB를 넘으면 전체를 되돌린다", async () => {
  const Term = require("../models/Term");
  const { classTasks } = require("../services/classTasks");
  const user = await student();
  const course_id = await Course.save(user, bio);
  const description = "가".repeat(5000);
  await Task.create(user, { title: "기존", description });
  for (let step = 0; step < 8; step++) {
    await db.execute(
      `INSERT INTO tasks(user_id,term_id,title,description)
       SELECT user_id,term_id,title,description FROM tasks WHERE user_id=? AND term_id=?`,
      [user.id, user.active_term_id],
    );
  }
  const input = {
    course_id,
    term_id: user.active_term_id,
    title: "새 과제",
    description,
    days_before: 0,
    from: "2027-03-01",
    to: "2027-06-20",
    timezone: user.timezone,
    version: 1,
  };
  const { rows } = classTasks(await Term.contents(user), input);
  assert.equal(rows.length, 32);
  await assert.rejects(
    () => Term.addClassTasks(user, { ...input, selected: rows.map((r) => r.date) }),
    /4MB/,
  );
  assert.equal((await Task.list(user)).length, 256);
  assert.equal((await Term.addClassTasks(user, { ...input, selected: rows[0].date })).length, 1);
});
