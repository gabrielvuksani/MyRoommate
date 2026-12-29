/** An answer the person should see, as opposed to something that broke. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
