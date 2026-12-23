const express = require("express");
const { ensureAuthenticatedApi } = require("../middlewares/auth");
const Task = require("../models/Task");
const Term = require("../models/Term");
const { classTasks } = require("../services/classTasks");
const { plan, today } = require("../services/plan");
const router = express.Router();
router.use(ensureAuthenticatedApi);
for (const [path, filter] of [
  ["/", "all"],
  ["/today", "today"],
  ["/week", "week"],
  ["/overdue", "overdue"],
  ["/trash", "trash"],
]) {
  router.get(path, async (req, res) => {
    const tasks = await Task.list(req.user);
    res.json(plan(tasks, filter, today(req.user.timezone)));
  });
}
router.post("/classes/preview", async (req, res) => {
  res.json(classTasks(await Term.contents(req.user), req.body || {}));
});
router.post("/classes", async (req, res) => {
  const ids = await Term.addClassTasks(req.user, req.body || {});
  res.status(201).json({ ids });
});
router.post("/", async (req, res) => {
  const ids = await Task.create(req.user, req.body || {});
  res.status(201).json({ id: ids[0], ids });
});
router.patch("/:id", async (req, res) => {
  const version = await Task.update(req.user, req.params.id, req.body || {});
  res.json({ success: true, version });
});
router.delete("/:id", async (req, res) => {
  await Task.move(req.user, req.params.id, req.body || {}, "trash");
  res.json({ success: true });
});
router.post("/:id/restore", async (req, res) => {
  await Task.move(req.user, req.params.id, req.body || {}, "restore");
  res.json({ success: true });
});
module.exports = router;
