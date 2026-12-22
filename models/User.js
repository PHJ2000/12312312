const db = require("../config/db");
const { InputError, StaleEdit, text, timezone, getTerm, number } = require("../services/plan");

async function findByEmail(email) {
  const [[user]] = await db.execute(
    "SELECT id,email,name,password_hash,auth_version FROM users WHERE email=?",
    [email],
  );
  return user;
}
async function findById(id) {
  const [[user]] = await db.execute(
    "SELECT id,email,name,auth_version,timezone,active_term_id FROM users WHERE id=?",
    [id],
  );
  return user;
}
function createUser({ email, name, passwordHash, zone }) {
  return db.transaction(async (tx) => {
    const [result] = await tx.execute(
      "INSERT INTO users(email,name,password_hash,timezone) VALUES(?,?,?,?)",
      [email, name, passwordHash, zone],
    );
    const [term] = await tx.execute("INSERT INTO terms(user_id,name) VALUES(?,'기본 학기')", [
      result.insertId,
    ]);
    await tx.execute("UPDATE users SET active_term_id=? WHERE id=?", [term.insertId, result.insertId]);
    return result.insertId;
  });
}
async function listTerms(user, connection = db) {
  const [terms] = await connection.execute(
    "SELECT id,name,starts_on,ends_on FROM terms WHERE user_id=? ORDER BY id DESC",
    [user.id],
  );
  return terms;
}
// Lock one account to make overlap checks and semester changes atomic across tabs.
function edit(user, termId, work) {
  return db.transaction(async (tx) => {
    const [[fresh]] = await tx.execute(
      "SELECT active_term_id,auth_version FROM users WHERE id=? FOR UPDATE",
      [user.id],
    );
    if (!fresh || fresh.auth_version !== user.auth_version)
      throw new InputError("세션이 만료되었습니다.", 401);
    if (
      fresh.active_term_id !== user.active_term_id ||
      (termId !== undefined && number(termId, "학기") !== fresh.active_term_id)
    )
      throw new StaleEdit("선택한 학기가 바뀌었습니다. 새로고침하세요.");
    return work(tx);
  });
}
function addTerm(user, values) {
  const term = getTerm(values);
  return edit(user, values.term_id, async (tx) => {
    const [result] = await tx.execute("INSERT INTO terms(user_id,name,starts_on,ends_on) VALUES(?,?,?,?)", [
      user.id,
      term.name,
      term.starts_on,
      term.ends_on,
    ]);
    await tx.execute("UPDATE users SET active_term_id=? WHERE id=?", [result.insertId, user.id]);
    return result.insertId;
  });
}
function selectTerm(user, values) {
  const id = number(values.selected, "학기");
  return edit(user, values.term_id, async (tx) => {
    const [[term]] = await tx.execute("SELECT id FROM terms WHERE id=? AND user_id=?", [id, user.id]);
    if (!term) throw new InputError("학기를 찾을 수 없습니다.", 404);
    await tx.execute("UPDATE users SET active_term_id=? WHERE id=?", [id, user.id]);
  });
}
function saveProfile(user, values) {
  const name = text(values.name, "이름", 100, true);
  const zone = timezone(values.timezone);
  return edit(user, values.term_id, (tx) =>
    tx.execute("UPDATE users SET name=?,timezone=? WHERE id=?", [name, zone, user.id]),
  );
}
async function changePassword(user, hash) {
  const [result] = await db.execute(
    "UPDATE users SET password_hash=?,auth_version=auth_version+1 WHERE id=? AND auth_version=?",
    [hash, user.id, user.auth_version],
  );
  if (result.affectedRows !== 1) throw new InputError("다시 로그인하세요.", 401);
}
module.exports = {
  findByEmail,
  findById,
  createUser,
  listTerms,
  edit,
  addTerm,
  selectTerm,
  saveProfile,
  changePassword,
};
