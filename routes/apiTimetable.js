const express = require("express");
const { ensureAuthenticatedApi } = require("../middlewares/auth");
const Course = require("../models/Course");
const router = express.Router();
router.use(ensureAuthenticatedApi);
router.get("/", async (req, res) => res.json(await Course.list(req.user)));
router.post("/", async (req, res) =>
  res.status(201).json({ id: await Course.save(req.user, req.body || {}) }),
);
router.post("/:id/change", async (req, res) => {
  const date = await Course.change(req.user, req.params.id, req.body || {});
  res.json({ date });
});
router.put("/:id", async (req, res) => {
  const id = await Course.save(req.user, req.body || {}, req.params.id);
  res.json({ id });
});
router.delete("/:id", async (req, res) => {
  await Course.remove(req.user, req.params.id, req.body || {});
  res.json({ success: true });
});
module.exports = router;
