/**
 * The home whose pages are on the screen right now, null for none, and undefined while nobody knows. What was
 * looked up last can be a moment ahead of the screen, and what someone does is about what they see.
 */
export const screen: { home: string | null | undefined } = { home: undefined };
