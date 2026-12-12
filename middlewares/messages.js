// Store short, one-use notices between a form submission and its redirected page.
module.exports = function messages(req, res, next) {
  // A browser can follow Location as soon as the response headers arrive.
  // Commit new session IDs, CSRF tokens and notices before sending them.
  const redirect = res.redirect.bind(res);
  res.redirect = (...args) => {
    if (!req.session) return redirect(...args);
    return req.session.save((error) => {
      if (error) return next(error);
      redirect(...args);
    });
  };
  req.flash = (type, value) => {
    if (type !== "error" && type !== "success") return [];
    const key = "notice_" + type;
    if (value !== undefined) {
      req.session[key] = [String(value)];
      return 1;
    }
    if (!Object.hasOwn(req.session, key)) return [];
    const messages = req.session[key];
    delete req.session[key];
    return messages;
  };
  next();
};
