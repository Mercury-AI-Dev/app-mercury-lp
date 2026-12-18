// Pure logic of the request page. No DOM access here so Node tests can import it.

export const INDUSTRY_KEY_PATTERN = /^[a-z]{1,20}$/;
export const MIN_FILL_MS = 3000;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const EMAIL_MAX_LENGTH = 254;

/** Industry key from "?i=auto". Returns null when absent or not a plain lowercase key. */
export function parseIndustryKey(search) {
  const value = new URLSearchParams(search).get("i");
  return value !== null && INDUSTRY_KEY_PATTERN.test(value) ? value : null;
}

/** The industry entry of the config, or null. Object.hasOwn keeps "constructor" and "__proto__" out. */
export function getIndustry(config, key) {
  if (key === null || !Object.hasOwn(config.industries, key)) return null;
  return config.industries[key];
}

export function isValidEmail(value) {
  const email = String(value).trim();
  return email.length > 0 && email.length <= EMAIL_MAX_LENGTH && EMAIL_PATTERN.test(email);
}

/** Honeypot filled, or the form was sent faster than a person can. Such a send is answered with a fake success and never leaves the browser. */
export function looksAutomated({ website, openedAt, now }) {
  return String(website).trim() !== "" || now - openedAt < MIN_FILL_MS;
}

/** The body sent to the web app. The browser sends only the industry KEY; names, mail text and links live in the sheet. */
export function buildRequest({ industry, email, consentVersion, turnstileToken, website, openedAt }) {
  return {
    industry,
    email: String(email).trim(),
    consent: true,
    consentVersion,
    turnstileToken,
    website,
    openedAt,
  };
}

/** "success" (sent, or the same address again: shown the same on purpose), "held" (accepted, a person will reply), or "error". */
export function interpretResponse(body) {
  if (body === null || typeof body !== "object" || body.ok !== true) return "error";
  if (body.result === "sent" || body.result === "duplicate") return "success";
  if (body.result === "held") return "held";
  return "error";
}
