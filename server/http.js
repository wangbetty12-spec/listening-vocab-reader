function parseCookies(req) {
  const raw = req.headers.cookie || "";
  return Object.fromEntries(raw.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const index = part.indexOf("=");
    return index < 0 ? [part, ""] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
  }));
}

function cookie(name, value, req, maxAge) {
  const secure = process.env.NODE_ENV === "production" || req.headers["x-forwarded-proto"] === "https";
  const flags = [name + "=" + encodeURIComponent(value), "Path=/api/assessment", "HttpOnly", "SameSite=Lax"];
  if (maxAge !== undefined) flags.push("Max-Age=" + maxAge);
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

function clearCookie(name, req) {
  return cookie(name, "", req, 0);
}

function send(res, status, data, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  Object.entries(headers).forEach(([key, value]) => res.setHeader(key, value));
  res.end(JSON.stringify(data));
}

function sendCsv(res, filename, content) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=\"" + filename + "\"");
  res.setHeader("Cache-Control", "no-store");
  res.end("\uFEFF" + content);
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function csv(rows) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  let data = "";
  for await (const chunk of req) data += chunk;
  if (!data) return {};
  try { return JSON.parse(data); } catch { return {}; }
}

function requestUrl(req) {
  const host = req.headers.host || "localhost";
  const proto = req.headers["x-forwarded-proto"] || "http";
  return new URL(req.url || "/", proto + "://" + host);
}

function requireSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let parsed;
  try { parsed = new URL(origin); } catch { throw new Error("origin_forbidden"); }
  const allowed = process.env.APP_BASE_URL ? new URL(process.env.APP_BASE_URL).host : req.headers.host;
  if (parsed.host !== allowed) throw new Error("origin_forbidden");
}

module.exports = { clearCookie, cookie, csv, parseCookies, readBody, requestUrl, requireSameOrigin, send, sendCsv };
