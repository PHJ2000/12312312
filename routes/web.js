const express = require("express");
const { ensureAuthenticated } = require("../middlewares/auth");
const User = require("../models/User"),
  Task = require("../models/Task"),
  Course = require("../models/Course");
const { InputError, StaleEdit, number, localDate, today } = require("../services/plan");
const { classTasks, maxDays } = require("../services/classTasks");
const { DateTime } = require("luxon");
const { taskList } = require("../services/taskList");
const { dashboard, timetable } = require("../services/schedule");
const Term = require("../models/Term");
const { calendar, studyCalendar } = require("../services/calendar");
const { studyWeek, selectedTimes } = require("../services/study");
const { original, originalKey } = require("../services/occurrences");
const router = express.Router();

router.get("/", (req, res) => res.redirect(req.isAuthenticated() ? "/dashboard" : "/auth/login"));
router.use(ensureAuthenticated);
router.use(async (req, res, next) => {
  const terms = req.path === "/settings" && req.method === "GET"
    ? await Term.overview(req.user)
    : await User.listTerms(req.user);
  const term = terms.find((item) => item.id === req.user.active_term_id);
  if (!term) throw new InputError("학기 정보를 다시 불러와 주세요.", 409);
  Object.assign(res.locals, { term, terms });
  next();
});
function handled(error) {
  if (error instanceof InputError) return error;
  if (error.code === "ER_DUP_ENTRY") return new InputError("이미 사용한 이름입니다.", 409);
  throw error;
}
function mutation(action, success, fallback) {
  return async (req, res) => {
    try {
      const message = await action(req);
      req.flash("success", message);
      res.redirect(303, typeof success === "function" ? success(req) : success);
    } catch (e) {
      const error = handled(e);
      req.flash("error", error.message);
      res.redirect(303, fallback || "/dashboard");
    }
  };
}
router.get("/dashboard", async (req, res) => {
  const { term, courses, tasks } = await Term.contents(req.user);
  res.render("dashboard", {
    title: "한눈에 보기",
    ...dashboard(res.locals.now, req.query.date, term, courses, tasks),
  });
});
router.get("/dashboard/study", async (req, res) => {
  const data = await Term.contents(req.user);
  const week = studyWeek(today(data.timezone), req.query, data);
  res.render("study", { title: "주간 공강 찾기", term: data.term, timezone: data.timezone, ...week });
});
router.get("/dashboard/study.ics", async (req, res) => {
  const data = await Term.contents(req.user);
  const now = today(data.timezone);
  const times = selectedTimes(now, req.query, data);
  res.attachment("study-" + times.from.toISODate() + "-" + times.from.toFormat("HHmm") + ".ics")
    .type("text/calendar")
    .send(studyCalendar(now, data.term.id, times));
});
router.get("/courses", async (req, res) => {
  const courses = await Course.list(req.user);
  const changes = courses.flatMap((c) => (c.changes || []).map((item) => ({
    ...item, id: c.id, name: c.name,
  }))).sort((a,b) => originalKey(a).localeCompare(originalKey(b)));
  res.render("courses", { title: "시간표", courses, table: timetable(courses), changes });
});
async function changeForm(req, res, submitted, error) {
  const id = number(req.params.id, "강의");
  const course = (await Course.list(req.user)).find((c) => c.id === id);
  if (!course) throw new InputError("강의를 찾지 못했습니다.", 404);
  const { date, start, meeting } = original(course, res.locals.term, submitted || req.query);
  const current = course.changes?.find((item) =>
    item.original_date === date && item.original_start.slice(0, 5) === start);
  if (error) res.locals.messages.error = [error.message];
  const values = submitted?.action === "move" ? submitted :
    current?.new_date ? current : { ...meeting, new_date: date };
  res.status(error?.status || 200).render("change", {
    title: "하루만 변경", course, date, start, meeting, change: current, values,
    readOnly: error instanceof StaleEdit,
  });
}
router.get("/courses/:id/change", (req, res) => changeForm(req,res));
router.post("/courses/:id/change", async (req, res) => {
  try {
    const date = await Course.change(req.user, req.params.id, req.body);
    const messages = {
      move: "보강 일정을 저장했습니다.", skip: "하루 휴강으로 표시했습니다.", reset: "정규 수업으로 복원했습니다.",
    };
    req.flash("success", messages[req.body.action]);
    res.redirect(303, "/dashboard?date=" + date);
  } catch (err) {
    return changeForm(req, res, req.body, handled(err));
  }
});

async function courseForm(req, res, submitted, error) {
  const courses = await Course.list(req.user);
  const course = req.params.id ? courses.find((c) => c.id === number(req.params.id, "강의")) : null;
  if (req.params.id && !course) throw new InputError("강의를 찾지 못했습니다.", 404);
  const title = course ? "강의 수정" : "강의 추가";
  const values = submitted || course || { color: "mint" };
  if (error) res.locals.messages.error = [error.message];
  res.status(error?.status || 200).render("course", {
    title,
    course,
    values,
    readOnly: error instanceof StaleEdit,
  });
}
router.get("/courses/new", (req, res) => courseForm(req, res));
router.get("/courses/:id/edit", (req, res) => courseForm(req, res));
async function saveCourse(req, res) {
  try {
    await Course.save(req.user, req.body, req.params.id);
    req.flash("success", req.params.id ? "강의를 수정했습니다." : "강의를 추가했습니다.");
    res.redirect(303, "/courses");
  } catch (err) {
    return courseForm(req, res, req.body, handled(err));
  }
}
router.post("/courses", saveCourse);
router.post("/courses/:id/edit", saveCourse);
router.post(
  "/courses/:id/delete",
  mutation(
    async (req) => {
      await Course.remove(req.user, req.params.id, req.body);
      return "강의를 삭제했습니다. 연결된 과제는 미분류로 남겼습니다.";
    },
    "/courses",
    "/courses",
  ),
);

function back(req) {
  const value = req.body.back;
  if (value === "/dashboard") return value;
  if (typeof value === "string" && /^\/(tasks|dashboard)(\?[^#\r\n]*)?$/.test(value)) return value;
  return "/tasks";
}
router.get("/tasks", async (req, res) => {
  const { tasks, courses } = await Term.contents(req.user);
  res.render("tasks", { title: "과제", courses, ...taskList(tasks, req.query, res.locals.now) });
});
async function assignmentForm(req, res, mode) {
  let preview = null, status = 200, snapshot;
  let values = req.body || {};
  try {
    if (mode === "save") {
      const ids = await Term.addClassTasks(req.user, values);
      req.flash("success", "수업일에 맞춰 과제 " + ids.length + "건을 등록했습니다.");
      return res.redirect(303, "/tasks?course=" + number(values.course_id, "강의"));
    }
    if (mode === "preview") {
      snapshot = await Term.contents(req.user);
      preview = classTasks(snapshot, values);
    }
  } catch (e) {
    const error = handled(e);
    res.locals.messages.error = [error.message];
    status = error.status;
  }
  const { courses, term, timezone } = snapshot || await Term.contents(req.user);
  if (req.method === "GET") {
    const date = today(timezone).toISODate();
    const from = term.starts_on && (date < term.starts_on || date > term.ends_on) ? term.starts_on : date;
    const end = DateTime.fromISO(from, { zone: "utc" }).plus({ days: maxDays - 1 }).toISODate();
    const last = term.ends_on || "2099-12-31";
    values = { course_id: req.query.course, from, to: end > last ? last : end, days_before: 0, priority: 2 };
  }
  return res.status(status).render("class-tasks", {
    title: preview ? "수업일별 과제 확인" : "수업일에 맞춰 과제 추가",
    term, timezone, values, preview, courses: courses.filter((c) => c.meetings.length),
  });
}
router.get("/tasks/classes", (req, res) => assignmentForm(req, res, "edit"));
router.post("/tasks/classes/edit", (req, res) => assignmentForm(req, res, "edit"));
router.post("/tasks/classes/preview", (req, res) => assignmentForm(req, res, "preview"));
router.post("/tasks/classes", (req, res) => assignmentForm(req, res, "save"));

async function taskForm(req, res, submitted, error) {
  const { courses, tasks } = await Term.contents(req.user);
  const task = req.params.id
    ? tasks.find((t) => t.id === number(req.params.id, "과제") && !t.removed_at)
    : null;
  if (req.params.id && !task) throw new InputError("과제를 찾지 못했습니다.", 404);
  const title = task ? "과제 수정" : "과제 추가";
  const values = submitted ||
    task || { due_date: localDate(req.query.date) || "", priority: 2, course_id: req.query.course || "" };
  if (error) res.locals.messages.error = [error.message];
  res
    .status(error?.status || 200)
    .render("task", { title, task, values, courses, readOnly: error?.status === 409 });
}
router.get("/tasks/new", (req, res) => taskForm(req, res));
router.get("/tasks/:id/edit", (req, res) => taskForm(req, res));
async function saveTask(req, res) {
  try {
    if (req.params.id) {
      await Task.update(req.user, req.params.id, req.body);
      req.flash("success", "과제를 수정했습니다.");
    } else {
      const ids = await Task.create(req.user, req.body);
      req.flash("success", ids.length + "개의 과제를 추가했습니다.");
    }
    res.redirect(303, "/tasks");
  } catch (err) {
    return taskForm(req, res, req.body, handled(err));
  }
}
router.post("/tasks", saveTask);
router.post("/tasks/:id/edit", saveTask);
for (const [path, status, message] of [
  ["complete", "done", "완료했습니다."],
  ["reopen", "pending", "다시 할 일로 옮겼습니다."],
]) {
  router.post(
    "/tasks/:id/" + path,
    mutation(
      async (req) => {
        await Task.update(req.user, req.params.id, {
          status,
          version: req.body.version,
          term_id: req.body.term_id,
        });
        return message;
      },
      back,
      "/tasks",
    ),
  );
}
for (const [path, action, message] of [
  ["delete", "trash", "휴지통으로 옮겼습니다."],
  ["restore", "restore", "과제를 복원했습니다."],
  ["purge", "purge", "과제를 영구 삭제했습니다."],
]) {
  router.post(
    "/tasks/:id/" + path,
    mutation(
      async (req) => {
        await Task.move(req.user, req.params.id, req.body, action);
        return message;
      },
      back,
      "/tasks",
    ),
  );
}
router.get("/settings", (req, res) => res.render("settings", { title: "학기와 계정" }));
router.post(
  "/terms",
  mutation(
    async (req) => {
      await User.addTerm(req.user, req.body);
      return "새 학기로 전환했습니다.";
    },
    "/dashboard",
    "/settings",
  ),
);
router.post(
  "/terms/select",
  mutation(
    async (req) => {
      await User.selectTerm(req.user, req.body);
      return "학기를 전환했습니다.";
    },
    "/dashboard",
    "/settings",
  ),
);
router.post(
  "/settings/profile",
  mutation(
    async (req) => {
      await User.saveProfile(req.user, req.body);
      return "프로필을 저장했습니다.";
    },
    "/settings",
    "/settings",
  ),
);
function exportTerm(req) {
  return req.query.term_id === undefined ? req.user.active_term_id : number(req.query.term_id, "학기");
}
router.get("/calendar.ics", async (req, res) => {
  const { term, courses, tasks, timezone } = await Term.contents(req.user, exportTerm(req));
  res
    .attachment("campus-" + term.id + ".ics")
    .type("text/calendar")
    .send(calendar(term, courses, tasks, today(timezone)));
});
router.get("/export.json", async (req, res) => {
  const id = exportTerm(req);
  const payload = await require("../services/transfer").snapshot(req.user, { id });
  res.attachment("term-" + id + ".json").json(payload);
});
module.exports = router;
