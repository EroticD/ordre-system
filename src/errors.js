export class AppError extends Error {
  constructor(message, code = "error") {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}
