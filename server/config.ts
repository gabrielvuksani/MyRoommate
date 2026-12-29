const isProduction = process.env.NODE_ENV === "production";

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (secret) return secret;
  if (isProduction) throw new Error("SESSION_SECRET must be set in production");
  return "development-only-secret";
}

function vapid() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT } = process.env;
  if (!publicKey && !privateKey) return null;
  if (!publicKey || !privateKey) {
    throw new Error("Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither to turn push off");
  }
  return { publicKey, privateKey, subject: VAPID_SUBJECT || "mailto:notifications@myroommate.app" };
}

export const config = {
  isProduction,
  port: Number(process.env.PORT) || 5000,
  sessionSecret: sessionSecret(),
  vapid: vapid(),
};
