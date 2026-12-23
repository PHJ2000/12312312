// The server enforces term ownership and checks the token on every write.
// When a user returns to an old tab, keep any draft in the form for copying.
const notice = document.querySelector("#term-notice");
if (notice) {
  const token = document.querySelector('form[action="/auth/logout"] input[name="_csrf"]').value;
  let latest = 0;
  async function checkTerm() {
    if (document.hidden) return;
    const request = ++latest;
    try {
      const response = await fetch("/api/session", { cache: "no-store" });
      if (!response.ok) return;
      const current = await response.json();
      if (request === latest)
        notice.hidden = current.authenticated && current.csrf === token &&
          String(current.term_id) === notice.dataset.term;
    } catch {
      // An interrupted check is inconclusive. The server still validates submissions.
    }
  }
  window.addEventListener("focus", checkTerm);
  document.addEventListener("visibilitychange", checkTerm);
  document.addEventListener("submit", (event) => {
    if (notice.hidden || !event.target.elements.namedItem("term_id")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    notice.focus();
    checkTerm();
  }, true);
}
const selection = document.querySelector('form[action="/terms/select"] select');
if (selection) {
  const showTerm = () => {
    document.querySelector("#term-preview").textContent = selection.selectedOptions[0].dataset.summary;
  };
  selection.addEventListener("change", showTerm);
  showTerm();
}
const group = document.querySelector("#meetings");
if (group) {
  const add = document.querySelector("#add-meeting");
  const template = document.querySelector("#meeting-template");
  function indexRows() {
    const rows = group.querySelectorAll(".meeting");
    rows.forEach((row, index) => {
      for (const input of row.querySelectorAll("[name]"))
        input.name = input.name.replace(/meetings\[\d+\]/, "meetings[" + index + "]");
      row.querySelector("button").setAttribute("aria-label", "수업 시간 " + (index + 1) + " 삭제");
    });
    add.disabled = rows.length >= 10;
  }
  indexRows();
  add.addEventListener("click", () => {
    if (group.children.length >= 10) return;
    group.append(template.content.cloneNode(true));
    indexRows();
    group.lastElementChild.querySelector("select").focus();
  });
  group.addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove]");
    if (!remove) return;
    remove.closest(".meeting").remove();
    if (!group.children.length) group.append(template.content.cloneNode(true));
    indexRows();
    add.focus();
  });
}
for (const form of document.querySelectorAll("form[data-confirm]")) {
  form.addEventListener("submit", (event) => {
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
}
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});

const restore = document.querySelector("#restore");
if (restore) {
  const info = document.querySelector("#restore-info");
  const pick = restore.elements.file;
  let snapshot;
  pick.onchange = async () => {
    snapshot = null;
    info.textContent = "";
    const file = pick.files[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      info.textContent = "4MB 이하 학기 파일을 선택하세요.";
      return;
    }
    try {
      const obj = JSON.parse(await file.text());
      if (file !== pick.files[0]) return;
      if (
        ![1, 2].includes(obj?.format) ||
        typeof obj.term?.name !== "string" ||
        !Array.isArray(obj.tasks) ||
        !Array.isArray(obj.courses)
      )
        throw Error();
      info.textContent =
        obj.term.name +
        " · " +
        obj.timezone +
        " · 강의 " +
        obj.courses.length +
        "개 · 과제 " +
        obj.tasks.length +
        "개" + (obj.format === 2 ? " · 휴강·보강 " +
          obj.courses.reduce((total, c) => total + (c.changes?.length || 0), 0) + "건" : "");
      snapshot = obj;
    } catch {
      info.textContent = "올바른 학기 JSON 파일을 선택하세요.";
    }
  };
  restore.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!snapshot) {
      info.textContent = "가져올 학기 파일을 확인하세요.";
      return;
    }
    const button = restore.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    try {
      const response = await fetch("/api/terms/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": restore.elements._csrf.value },
        body: JSON.stringify({
          name: restore.elements.namedItem("name").value,
          term_id: restore.elements.term_id.value,
          data: snapshot,
        }),
      });
      const body = await response.json();
      if (!response.ok) {
        info.textContent = body.error || "파일 형식을 확인하세요.";
        return;
      }
      location.assign("/dashboard");
    } catch {
      info.textContent = "처리 결과를 확인할 수 없습니다. 새로고침 후 학기 목록을 확인하세요.";
    } finally {
      button.disabled = false;
    }
  });
}

const datePicks = document.querySelector("#class-picks");
const classSubmit = document.querySelector("#class-submit");
if (classSubmit) {
  function updateCount() {
    const count = datePicks.querySelectorAll('input[name="selected"]:checked:enabled').length;
    classSubmit.disabled = !count;
    classSubmit.textContent = "과제 " + count + "건 등록";
  }
  datePicks.addEventListener("change", updateCount);
  updateCount();
}
