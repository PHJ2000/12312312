// Forms submit normally. Client-side code only adds repeated meeting fields and confirms irreversible actions.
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
        obj?.format !== 1 ||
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
        "개";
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
