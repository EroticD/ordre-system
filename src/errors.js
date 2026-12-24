// SPDX-License-Identifier: GPL-3.0-or-later
export class AppError extends Error {
  constructor(message, code = "error") {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}
