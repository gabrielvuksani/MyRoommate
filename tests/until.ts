// The real one, also while a test has made up the clock.
const later = setTimeout;

/** A short moment, for something that should not happen. Never for something that should: see until. */
export const settle = (ms = 100) => new Promise<void>((resolve) => later(resolve, ms));

/** Asks again until it is so, for as long as a busy computer may need. Leaves a made-up clock alone. */
export async function until<T>(check: () => T | Promise<T>): Promise<T> {
  for (const end = performance.now() + 15_000; ; await settle(20)) {
    try {
      return await check();
    } catch (error) {
      if (performance.now() > end) throw error;
    }
  }
}
