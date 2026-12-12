const session = require("express-session");
const { createHash } = require("node:crypto");
const db = require("./db");
const digest = (sid) => createHash("sha256").update(sid).digest("hex");
const lifetime = 1000 * 60 * 60 * 12;
const expiry = (value) =>
  value.cookie.expires ? new Date(value.cookie.expires).getTime() : Date.now() + lifetime;

class MySQLStore extends session.Store {
  get(sid, cb) {
    db.execute("SELECT payload FROM planner_sessions WHERE digest=? AND expires>?", [
      digest(sid),
      Date.now(),
    ]).then(([[row]]) => cb(null, row?.payload || null), cb);
  }
  set(sid, value, cb) {
    const json = JSON.stringify(value),
      ttl = expiry(value);
    db.execute(
      "INSERT INTO planner_sessions(digest,expires,payload) VALUES(?,?,?) ON DUPLICATE KEY UPDATE expires=?,payload=?",
      [digest(sid), ttl, json, ttl, json],
    ).then(() => cb(null), cb);
  }
  destroy(sid, cb) {
    db.execute("DELETE FROM planner_sessions WHERE digest=?", [digest(sid)]).then(() => cb(null), cb);
  }
  touch(sid, value, cb) {
    db.execute("UPDATE planner_sessions SET expires=? WHERE digest=?", [expiry(value), digest(sid)]).then(
      () => cb(null),
      cb,
    );
  }
  cleanup() {
    return db.execute("DELETE FROM planner_sessions WHERE expires<=? LIMIT 1000", [Date.now()]);
  }
}
module.exports = { MySQLStore, lifetime };
