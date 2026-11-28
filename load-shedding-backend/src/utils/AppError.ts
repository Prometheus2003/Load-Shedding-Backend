/** An error we throw on purpose. The global error handler turns it into a clean JSON response. */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public errors: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = "AppError";
  }
}
