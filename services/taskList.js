const { groupTasks, number, text } = require("./plan");

const views = {
  pending: "할 일",
  today: "오늘",
  week: "7일 이내",
  overdue: "기한 지남",
  done: "완료",
  trash: "휴지통",
  all: "전체",
};

function taskList(tasks, query, now) {
  const view = Object.hasOwn(views, query.view) ? query.view : "pending";
  const q = text(query.q, "검색어", 100);
  const course = query.course ? number(query.course, "강의") : null;
  const priority = query.priority ? number(query.priority, "우선순위", 1, 3) : null;
  const needle = q.toLowerCase();
  const filtered = tasks.filter(
    (t) =>
      (!course || t.course_id === course) &&
      (!priority || t.priority === priority) &&
      [t.title, t.course_name, t.description].some((v) => v?.toLowerCase().includes(needle)),
  );
  const groups = groupTasks(filtered, now);
  const href = (key) =>
    "/tasks?" + new URLSearchParams({ view: key, q, course: course || "", priority: priority || "" });
  const tabs = Object.entries(views).map(([key, label]) => ({
    key,
    label,
    count: groups[key].length,
    href: href(key),
  }));
  return { tasks: groups[view], view, q, course, priority, tabs, backPath: href(view) };
}

module.exports = { taskList };
