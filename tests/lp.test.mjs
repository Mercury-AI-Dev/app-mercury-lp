import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildRequest, getIndustry, interpretResponse, isValidEmail, looksAutomated, parseIndustryKey } from "../site/assets/lp.js";

const html = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
const config = JSON.parse(html.match(/<script type="application\/json" id="config">([\s\S]*?)<\/script>/)[1]);

// One row per consent version ever used: [version, sha256 of the wording]. A reworded label with the old version fails the test below.
const CONSENT_TABLE = [["v1-2026-12-18", "a32b1055f700197455b430c01b2a5ad730ef9bcc0dec63d60aee7142ea164d7a"]];

test("consent wording is pinned to its version", () => {
  const hash = createHash("sha256").update(config.consent.label, "utf8").digest("hex");
  const row = CONSENT_TABLE.find(([version]) => version === config.consent.version);
  assert.ok(row, `version ${config.consent.version} has no row in CONSENT_TABLE (add one when you raise the version)`);
  assert.equal(hash, row[1], "the wording changed without a new version: raise consent.version in site/index.html");
  assert.match(config.consent.version, /^v[0-9]+-[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
});

test("industry key parsing", () => {
  assert.equal(parseIndustryKey("?i=auto"), "auto");
  assert.equal(parseIndustryKey(""), null);
  assert.equal(parseIndustryKey("?i=Auto"), null);
  assert.equal(parseIndustryKey("?i=a1"), null);
  assert.equal(parseIndustryKey("?i=" + "a".repeat(21)), null);
});

test("industry lookup ignores inherited keys", () => {
  assert.ok(getIndustry(config, "auto"));
  assert.equal(getIndustry(config, "retail"), null);
  assert.equal(getIndustry(config, "constructor"), null);
  assert.equal(getIndustry(config, null), null);
});

test("every industry has a two-line title and a two-line lead", () => {
  for (const industry of Object.values(config.industries)) {
    assert.equal(industry.title.length, 2);
    assert.equal(industry.lead.length, 2);
  }
});

test("auto wording", () => {
  const auto = getIndustry(config, "auto");
  assert.deepEqual(auto.title, ["自動車業界向け", "AI活用事例集"]);
  assert.deepEqual(auto.lead, ["販売・整備の現場で、AIを使って手間を減らす事例を", "まとめています。"]);
});

test("email check", () => {
  assert.equal(isValidEmail("a@example.com"), true);
  assert.equal(isValidEmail(" a@example.com "), true);
  for (const bad of ["", "a", "a@b", "a b@example.com", "@example.com", "a@@example.com", "a@example.com ".repeat(30)]) {
    assert.equal(isValidEmail(bad), false, bad);
  }
});

test("automation check", () => {
  const base = { website: "", openedAt: 10_000, now: 20_000 };
  assert.equal(looksAutomated(base), false);
  assert.equal(looksAutomated({ ...base, website: "x" }), true);
  assert.equal(looksAutomated({ ...base, now: 12_999 }), true);
  assert.equal(looksAutomated({ ...base, now: 13_000 }), false);
});

test("request carries the industry key and the consent version, never a name", () => {
  const body = buildRequest({ industry: "auto", email: " a@example.com ", consentVersion: "v1-2026-12-18", turnstileToken: "t", website: "", openedAt: 1 });
  assert.deepEqual(Object.keys(body).sort(), ["consent", "consentVersion", "email", "industry", "openedAt", "turnstileToken", "website"]);
  assert.equal(body.email, "a@example.com");
  assert.equal(body.consent, true);
});

test("response interpretation", () => {
  assert.equal(interpretResponse({ ok: true, result: "sent" }), "success");
  assert.equal(interpretResponse({ ok: true, result: "duplicate" }), "success");
  assert.equal(interpretResponse({ ok: true, result: "held" }), "held");
  assert.equal(interpretResponse({ ok: false, error: "turnstile" }), "error");
  assert.equal(interpretResponse({ ok: true, result: "other" }), "error");
  assert.equal(interpretResponse(null), "error");
});

test("wording of the screens matches the agreed text", () => {
  assert.equal(config.texts.successText, "ご入力いただいたメールアドレスに、まもなく資料が届きます");
  assert.equal(config.texts.heldText, "担当より改めてご連絡します");
  assert.equal(config.texts.spamNote, "届かない場合は、迷惑メールフォルダもご確認ください");
  // The spam-folder line belongs to the normal done screen only (not to the held one).
  const app = readFileSync(new URL("../site/assets/app.js", import.meta.url), "utf8");
  assert.equal(app.match(/renderDone\(t\.heldTitle[^)]*\)/)[0].includes("spamNote"), false);
  assert.equal((app.match(/t\.spamNote/g) ?? []).length, 2);
  assert.ok(!JSON.stringify(config.texts).includes("翌営業日"));
  assert.ok(!JSON.stringify(config).includes("芹澤"));
});

test("every character of the page is inside the font subset (re-run scripts/subset-font.py after adding wording)", () => {
  const charset = new Set(readFileSync(new URL("../site/assets/fonts/charset.txt", import.meta.url), "utf8"));
  const lines = new Set();
  for (const file of ["index.html", "assets/app.js", "assets/lp.js"]) {
    for (const ch of readFileSync(new URL("../site/" + file, import.meta.url), "utf8")) if (!/[\r\n\t]/.test(ch) && !charset.has(ch)) lines.add(ch);
  }
  assert.deepEqual([...lines], []);
});

// The repository is public: nothing that must stay private may be committed.
test("no document links, personal names or secrets in tracked files", () => {
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter((f) => /\.(html|js|mjs|gs|md|yml|json|css)$/.test(f));
  const forbidden = [
    [/drive\.google\.com\/(file|drive|open)/, "a Drive document link"],
    [/docs\.google\.com\/(document|presentation|spreadsheets)\/d\//, "a Google document link"],
    [/serizawa|芹澤/i, "a personal name"],
    [/@mercury-ai\.jp|@mcfg\.jp/, "a mail address"],
    [/0x4[A-Za-z0-9_-]{20,}/, "a Turnstile-looking key"],
  ];
  for (const file of files) {
    if (file.startsWith("tests/")) continue; // this file names the patterns
    const text = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    for (const [pattern, what] of forbidden) assert.ok(!pattern.test(text), `${file} contains ${what}`);
  }
});
