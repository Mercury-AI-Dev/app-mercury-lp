import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../gas/industry-request.gs", import.meta.url), "utf8");
const T0 = Date.parse("2026-12-20T03:00:00Z"); // 12:00 JST
const SETTING_ROW = ["auto", "自動車販売会社", "https://drive.google.com/file/d/TESTONLY/view", "【資料】AI活用事例集", "ご請求ありがとうございます。\n資料はこちらです。\n{{資料URL}}"];

// A fake Google environment: an in-memory spreadsheet, mail outbox, script properties, clock and Turnstile.
function makeWorld(opts = {}) {
  const world = {
    nowMs: opts.nowMs ?? T0,
    sheets: new Map(),
    props: new Map(Object.entries({ TURNSTILE_SECRET: "test-secret", NOTIFY_TO: "staff@example.test", ...(opts.props ?? {}) })),
    mails: [],
    quota: opts.quota ?? 100,
    turnstileOk: opts.turnstileOk ?? true,
    failMailTo: opts.failMailTo ?? null,
    lockFree: true,
  };
  const grid = (name) => {
    if (!world.sheets.has(name)) world.sheets.set(name, []);
    return world.sheets.get(name);
  };
  const sheetApi = (name) => ({
    getLastRow: () => grid(name).length,
    getRange: (row, col, nrows, ncols) => ({
      getValues: () => grid(name).slice(row - 1, row - 1 + nrows).map((r) => Array.from({ length: ncols }, (_, i) => r[col - 1 + i] ?? "")),
      setValues: (vals) => vals.forEach((v, i) => { grid(name)[row - 1 + i] = v.slice(); }),
      setNumberFormat: () => {},
    }),
  });
  const context = {
    JSON, String, Number, Date, Math, Object, Array, RegExp, isNaN,
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => world.lockFree, releaseLock: () => {} }) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (n) => (world.sheets.has(n) ? sheetApi(n) : null),
        insertSheet: (n) => { grid(n); return sheetApi(n); },
      }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => world.props.get(k) ?? null, setProperty: (k, v) => world.props.set(k, v) }) },
    MailApp: {
      getRemainingDailyQuota: () => world.quota,
      sendEmail: (m) => {
        if (world.failMailTo === m.to) throw new Error("mail failed");
        world.mails.push(m);
      },
    },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ success: world.turnstileOk }) }) },
    Utilities: {
      formatDate: (date, _tz, pattern) => {
        const p = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(date);
        return pattern === "yyyy-MM-dd" ? p.slice(0, 10) : p;
      },
    },
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.now_ = () => new Date(world.nowMs);
  grid("資料設定")[0] = ["業種キー", "業種名", "資料のURL", "件名", "本文"];
  if (opts.setting !== null) grid("資料設定")[1] = opts.setting ?? SETTING_ROW;
  world.post = (body) => {
    const out = context.doPost({ postData: { contents: typeof body === "string" ? body : JSON.stringify(body) } });
    return JSON.parse(out.text);
  };
  world.rows = () => grid("資料請求").slice(1);
  return world;
}

const valid = (over = {}) => ({ industry: "auto", email: "a@example.com", consent: true, consentVersion: "v1-2026-12-18", turnstileToken: "tok", website: "", openedAt: T0 - 10_000, ...over });

test("happy path: mail sent with the fixed first line, signature and display name; row recorded", () => {
  const w = makeWorld();
  assert.deepEqual(w.post(valid()), { ok: true, result: "sent" });
  const [toRequester, toStaff] = w.mails;
  assert.equal(toRequester.to, "a@example.com");
  assert.equal(toRequester.name, "マーキュリーインテリジェンス株式会社");
  assert.equal(toRequester.subject, "【資料】AI活用事例集");
  assert.ok(toRequester.body.startsWith("お心当たりがない場合は、このメールを破棄してください\n"));
  assert.ok(toRequester.body.includes("https://drive.google.com/file/d/TESTONLY/view"));
  assert.ok(!toRequester.body.includes("{{資料URL}}"));
  // The script adds nothing after the sheet's body: the signature is written in the sheet.
  assert.ok(toRequester.body.endsWith("https://drive.google.com/file/d/TESTONLY/view"));
  assert.ok(!toRequester.body.includes("ソリューション部"));
  assert.equal(toStaff.to, "staff@example.test");
  assert.equal(toStaff.subject, "【資料請求】自動車販売会社");
  const [row] = w.rows();
  assert.deepEqual([...row.slice(1)], ["自動車販売会社", "a@example.com", "v1-2026-12-18", "送った", "送信済み"]);
  assert.equal(row[0], "2026-12-20 12:00:00");
});

test("input checks", () => {
  const w = makeWorld();
  for (const bad of [
    "not json", "[]", "null",
    valid({ email: "nope" }), valid({ email: "" }), valid({ consent: false }), valid({ consent: "true" }),
    valid({ consentVersion: "latest" }), valid({ industry: "Auto" }), valid({ industry: "a".repeat(21) }),
  ]) {
    assert.deepEqual(w.post(bad), { ok: false, error: "invalid" });
  }
  assert.deepEqual(w.post("x".repeat(4001)), { ok: false, error: "invalid" });
  assert.deepEqual(w.post(valid({ industry: "retail" })), { ok: false, error: "unknown_industry" });
  assert.equal(w.mails.length, 0);
  assert.equal(w.rows().length, 0);
});

test("trap field and too-fast sends get a fake success and leave no trace", () => {
  const w = makeWorld();
  assert.deepEqual(w.post(valid({ website: "x" })), { ok: true, result: "sent" });
  assert.deepEqual(w.post(valid({ openedAt: T0 - 1000 })), { ok: true, result: "sent" });
  assert.deepEqual(w.post(valid({ openedAt: "now" })), { ok: true, result: "sent" });
  assert.equal(w.mails.length, 0);
  assert.equal(w.rows().length, 0);
});

test("Turnstile: failed check and missing secret are refused before anything is written", () => {
  const failed = makeWorld({ turnstileOk: false });
  assert.deepEqual(failed.post(valid()), { ok: false, error: "turnstile" });
  assert.deepEqual(failed.post(valid({ turnstileToken: "" })), { ok: false, error: "turnstile" });
  const noSecret = makeWorld({ props: { TURNSTILE_SECRET: null } });
  noSecret.props.delete("TURNSTILE_SECRET");
  assert.deepEqual(noSecret.post(valid()), { ok: false, error: "config" });
  assert.equal(failed.mails.length + noSecret.mails.length, 0);
});

test("Turnstile test mode: only the exact value skip skips the check; the notice says so; other limits still apply", () => {
  const off = makeWorld({ props: { TURNSTILE_SECRET: null, TURNSTILE_MODE: "skip" } });
  off.props.delete("TURNSTILE_SECRET");
  assert.deepEqual(off.post(valid({ turnstileToken: "" })), { ok: true, result: "sent" });
  assert.ok(off.mails.at(-1).body.includes("TURNSTILE_MODE=skip"));
  assert.ok(!off.mails[0].body.includes("TURNSTILE_MODE"));
  assert.deepEqual(off.post(valid({ email: "b@example.com", website: "x" })), { ok: true, result: "sent" }); // trap still answered as fake success
  assert.equal(off.rows().length, 1);
  for (const value of ["SKIP", "skip ", "true", "1", "required", ""]) {
    const w = makeWorld({ turnstileOk: false, props: { TURNSTILE_MODE: value } });
    assert.deepEqual(w.post(valid()), { ok: false, error: "turnstile" }, value);
  }
  const unset = makeWorld({ turnstileOk: false });
  assert.deepEqual(unset.post(valid()), { ok: false, error: "turnstile" });
});

test("the same address and industry within 10 minutes: success, no new row, no mail", () => {
  const w = makeWorld();
  w.post(valid());
  const mails = w.mails.length;
  w.nowMs += 5 * 60 * 1000;
  assert.deepEqual(w.post(valid()), { ok: true, result: "duplicate" });
  assert.equal(w.rows().length, 1);
  assert.equal(w.mails.length, mails);
});

test("the same address later, even for another industry: row 重複, no second mail, shown as success", () => {
  const w = makeWorld();
  w.post(valid());
  w.nowMs += 60 * 60 * 1000;
  const mails = w.mails.length;
  assert.deepEqual(w.post(valid()), { ok: true, result: "duplicate" });
  const rows = w.rows();
  assert.equal(rows.length, 2);
  assert.equal(rows[1][4], "重複");
  assert.equal(w.mails.filter((m) => m.to === "a@example.com").length, 1);
  assert.equal(w.mails.length, mails + 1); // only the staff note
  assert.equal(w.mails.at(-1).subject, "【資料請求】自動車販売会社");
});

test("address match ignores case", () => {
  const w = makeWorld();
  w.post(valid({ email: "Taro@Example.com" }));
  w.nowMs += 60 * 60 * 1000;
  w.post(valid({ email: "taro@example.com" }));
  assert.equal(w.rows()[1][4], "重複");
});

test("30 automatic mails a day: the 31st is stopped, shown as held, and only the first stop notifies", () => {
  const w = makeWorld();
  for (let i = 0; i < 30; i++) {
    w.nowMs += 1000;
    assert.deepEqual(w.post(valid({ email: `u${i}@example.com`, openedAt: w.nowMs - 10_000 })), { ok: true, result: "sent" });
  }
  const before = w.mails.length;
  w.nowMs += 1000;
  assert.deepEqual(w.post(valid({ email: "late1@example.com", openedAt: w.nowMs - 10_000 })), { ok: true, result: "held" });
  assert.equal(w.rows().at(-1)[4], "上限で止めた");
  assert.equal(w.mails.length, before + 1);
  assert.equal(w.mails.at(-1).subject, "【要対応】【資料請求】自動車販売会社");
  assert.ok(w.mails.at(-1).body.includes("上限"));
  w.nowMs += 1000;
  w.post(valid({ email: "late2@example.com", openedAt: w.nowMs - 10_000 }));
  assert.equal(w.rows().at(-1)[4], "上限で止めた");
  assert.equal(w.rows().at(-1)[5], "同日に通知済み");
  assert.equal(w.mails.length, before + 1);
  assert.ok(w.mails.every((m) => m.to !== "late1@example.com" && m.to !== "late2@example.com"));
});

test("the limit counts a Japan-time day: yesterday's mails do not count", () => {
  const w = makeWorld({ nowMs: Date.parse("2026-12-19T14:55:00Z") }); // 23:55 JST on the 19th
  for (let i = 0; i < 30; i++) {
    w.nowMs += 1000;
    w.post(valid({ email: `u${i}@example.com`, openedAt: w.nowMs - 10_000 }));
  }
  w.nowMs = Date.parse("2026-12-19T15:05:00Z"); // 00:05 JST on the 20th
  assert.deepEqual(w.post(valid({ email: "new@example.com", openedAt: w.nowMs - 10_000 })), { ok: true, result: "sent" });
});

test("a low mail quota counts as the limit", () => {
  const w = makeWorld({ quota: 5 });
  assert.deepEqual(w.post(valid()), { ok: true, result: "held" });
  assert.equal(w.rows()[0][4], "上限で止めた");
});

test("50 rows a day: refused, and the limit notice goes out once", () => {
  const w = makeWorld();
  for (let i = 0; i < 50; i++) {
    w.nowMs += 1000;
    w.post(valid({ email: `u${i}@example.com`, openedAt: w.nowMs - 10_000 }));
  }
  const before = w.mails.length;
  for (const addr of ["x1@example.com", "x2@example.com"]) {
    w.nowMs += 1000;
    assert.deepEqual(w.post(valid({ email: addr, openedAt: w.nowMs - 10_000 })), { ok: false, error: "busy" });
  }
  assert.equal(w.rows().length, 50);
  assert.equal(w.mails.length, before + 1);
  assert.ok(w.mails.at(-1).subject.includes("上限に達しました"));
});

test("a mail error is recorded as 失敗, shown as held, and staff are told", () => {
  const w = makeWorld({ failMailTo: "a@example.com" });
  assert.deepEqual(w.post(valid()), { ok: true, result: "held" });
  assert.equal(w.rows()[0][4], "失敗");
  assert.equal(w.mails.at(-1).subject, "【要対応】【資料請求】自動車販売会社");
  assert.ok(!w.mails.at(-1).body.includes("TESTONLY"));
});

test("bad settings never send a mail: wrong link prefix, missing placeholder, empty subject", () => {
  const cases = [
    [["auto", "自動車販売会社", "https://evil.example/x", "件名", "本文 {{資料URL}}"], "許可されていない"],
    [["auto", "自動車販売会社", "https://drive.google.com/file/d/T/view", "件名", "本文だけ"], "{{資料URL}}"],
    [["auto", "自動車販売会社", "https://drive.google.com/file/d/T/view", "", "本文 {{資料URL}}"], "件名が空"],
    [["auto", "自動車販売会社", "", "件名", "本文 {{資料URL}}"], "未設定"],
  ];
  for (const [setting, why] of cases) {
    const w = makeWorld({ setting });
    assert.deepEqual(w.post(valid()), { ok: true, result: "held" });
    assert.equal(w.rows()[0][4], "失敗");
    assert.ok(w.mails.every((m) => m.to !== "a@example.com"));
    assert.ok(w.mails.at(-1).body.includes(why), why);
  }
});

test("a subject from the sheet cannot inject mail headers", () => {
  const w = makeWorld({ setting: ["auto", "自動車販売会社", SETTING_ROW[2], "件名\r\nBcc: x@example.test", SETTING_ROW[4]] });
  w.post(valid());
  assert.ok(!/[\r\n]/.test(w.mails[0].subject));
});

test("a busy lock is refused without writing", () => {
  const w = makeWorld();
  w.lockFree = false;
  assert.deepEqual(w.post(valid()), { ok: false, error: "busy" });
  assert.equal(w.rows().length, 0);
});

test("GET is not an entry point", () => {
  const w = makeWorld();
  // doGet is reachable through the same context; here we only check the source names it as refusing.
  assert.ok(/function doGet\(\)\s*\{\s*return reply_\(\{ ok: false/.test(source));
});

test("the script holds no secret, address or link", () => {
  assert.ok(!/@[a-z0-9-]+\.(jp|com)/i.test(source.replace(/@\[\^\\s@\]\+/g, "")));
  assert.ok(!/drive\.google\.com\/(file|open)/.test(source));
});
