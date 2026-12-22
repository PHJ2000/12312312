const express = require("express");
const { ensureAuthenticatedApi } = require("../middlewares/auth");
const Term = require("../models/Term");
const { restore } = require("../services/transfer");
const { InputError } = require("../services/plan");

const router = express.Router();
router.get("/", ensureAuthenticatedApi, async (req, res) => {
  const terms = await Term.overview(req.user);
  res.json({ active_term_id: req.user.active_term_id, terms });
});
router.post("/import", ensureAuthenticatedApi, async (req, res) => {
  if (!req.body?.data) throw new InputError("학기 파일을 선택하세요.");
  const result = await restore(req.user, req.body);
  req.flash(
    "success",
    "학기를 복원했습니다. 강의 " + result.courses + "개와 과제 " + result.tasks + "개를 가져왔습니다.",
  );
  await new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));
  res.status(201).json(result);
});
module.exports = router;
