/** An answer the person should see, as opposed to something that broke. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** For something that was true when they saw it, and is not any more. The app looks everything up again when it gets a 409. */
export const changedMeanwhile = () => new HttpError(409, "Your household has changed since you opened this. Have a look and try again.");
