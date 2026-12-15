const crypto = require("node:crypto");
const net = require("node:net");

const TEACHER_SESSION_COOKIE = "emma_teacher_session";
const TEACHER_SESSION_SECONDS = 60 * 60 * 12;
const DEFAULT_TEACHER_ID = "00000000-0000-4000-8000-000000000001";

function configuration(env = process.env) {
  const password = env.TEACHER_PASSWORD;
  if (typeof password !== "string" || password.length < 8 || password.length > 256) {
    const error = new Error("teacher_password_not_configured");
    error.status = 503;
    throw error;
  }
  const secret = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("server_configuration_missing");
  const teacherId = env.TEACHER_USER_ID || DEFAULT_TEACHER_ID;
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(teacherId)) {
    throw new Error("server_configuration_missing");
  }
  const signingKey = crypto.createHmac("sha256", secret)
    .update("emma-vocabulary-lab/teacher-session/v1\0").update(password).digest();
  return { password, secret, teacherId, signingKey, trustVercelHeaders: env.VERCEL === "1" };
}

function matchesPassword(candidate, config = configuration()) {
  if (typeof candidate !== "string" || candidate.length > 256) return false;
  const digest = (value) => crypto.createHash("sha256").update(value, "utf8").digest();
  return crypto.timingSafeEqual(digest(candidate), digest(config.password));
}

function sign(encoded, signingKey) {
  return crypto.createHmac("sha256", signingKey).update(encoded).digest("base64url");
}

function issueSession(now = Date.now(), env = process.env) {
  const config = configuration(env);
  const issuedAt = Math.floor(now / 1000);
  const payload = {
    v: 1, sub: config.teacherId, iat: issuedAt,
    exp: issuedAt + TEACHER_SESSION_SECONDS,
    nonce: crypto.randomBytes(16).toString("base64url")
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return encoded + "." + sign(encoded, config.signingKey);
}

function verifySession(token, now = Date.now(), env = process.env) {
  if (typeof token !== "string" || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;
  try {
    const config = configuration(env);
    const expected = Buffer.from(sign(parts[0], config.signingKey), "base64url");
    const provided = Buffer.from(parts[1], "base64url");
    if (provided.length !== expected.length || !crypto.timingSafeEqual(expected, provided)) return null;
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const seconds = Math.floor(now / 1000);
    if (payload.v !== 1 || payload.sub !== config.teacherId ||
        !Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) ||
        payload.iat > seconds + 30 || payload.exp <= seconds ||
        payload.exp - payload.iat !== TEACHER_SESSION_SECONDS ||
        typeof payload.nonce !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(payload.nonce)) return null;
    return { id: config.teacherId };
  } catch {
    return null;
  }
}

function loginRateKey(req, config = configuration()) {
  // Vercel overwrites forwarding headers. Direct/local hosts must use the socket.
  const forwarded = config.trustVercelHeaders ? req.headers["x-vercel-forwarded-for"] || req.headers["x-forwarded-for"] || "" : "";
  const ip = String(Array.isArray(forwarded) ? forwarded[0] : forwarded).split(",")[0].trim();
  const direct = req.socket?.remoteAddress || "";
  const address = net.isIP(ip) ? ip : net.isIP(direct) ? direct : "unknown";
  return crypto.createHmac("sha256", config.secret)
    .update("emma-vocabulary-lab/teacher-login-rate/v1\0").update(address).digest("hex");
}

module.exports = {
  DEFAULT_TEACHER_ID, TEACHER_SESSION_COOKIE, TEACHER_SESSION_SECONDS,
  configuration, issueSession, loginRateKey, matchesPassword, verifySession
};
