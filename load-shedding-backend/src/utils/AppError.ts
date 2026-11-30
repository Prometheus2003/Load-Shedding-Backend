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
