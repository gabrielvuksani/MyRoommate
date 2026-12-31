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

function photos() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
  if (!url && !key) return null;
  if (!url || !key) throw new Error("Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or neither to turn profile photos off");
  return { url, key };
}

function email() {
  const { RESEND_API_KEY: apiKey, EMAIL_FROM: from, APP_URL: appUrl } = process.env;
  if (!apiKey && !from && !appUrl) return null;
  if (!apiKey || !from || !appUrl) {
    throw new Error("Set RESEND_API_KEY, EMAIL_FROM and APP_URL, or none of them to turn password reset off");
  }
  if (!/^https?:$/.test(URL.parse(appUrl)?.protocol ?? "")) throw new Error("APP_URL must be a web address, such as https://example.com");
  return { apiKey, from, appUrl };
}

export const config = {
  isProduction,
  port: Number(process.env.PORT) || 5000,
  sessionSecret: sessionSecret(),
  vapid: vapid(),
  photos: photos(),
  email: email(),
};
