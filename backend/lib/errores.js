// backend/lib/errores.js - Error con código HTTP (400, 401, 404, 409...)
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = { HttpError };
