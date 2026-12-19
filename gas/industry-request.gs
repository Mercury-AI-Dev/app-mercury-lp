// Request intake web app (Google Apps Script), bound to the intake spreadsheet.
// Public repository: this file holds NO secrets, NO personal names, NO document links and NO mail bodies.
//   Script properties (set by hand in the editor):  TURNSTILE_SECRET, NOTIFY_TO
//   Optional test switch: TURNSTILE_MODE = skip  (skips the Turnstile check; unset or any other value = required)
//   Sheet tab 資料設定 (one row per industry): 業種キー | 業種名 | 資料のURL | 件名 | 本文   (本文 must contain {{資料URL}})
// The URL of this web app is public (it is in the page), so every limit is enforced HERE, not in the browser.

var LOG_SHEET = "資料請求";
var SETTINGS_SHEET = "資料設定";
var LOG_HEADER = ["受付日時", "業種", "メールアドレス", "同意の文言の版", "自動送付", "通知メール"];
var COL = { time: 0, industry: 1, email: 2, consent: 3, sent: 4, notice: 5 };

var STATE_SENT = "送った";
var STATE_HELD = "上限で止めた";
var STATE_DUPLICATE = "重複";
var STATE_FAILED = "失敗";

var MAX_BODY_CHARS = 4000;
var MIN_FILL_MS = 3000;
var DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
var MAX_ROWS_PER_DAY = 50;
var MAX_AUTO_MAILS_PER_DAY = 30;
var MIN_MAIL_QUOTA = 10;
var DISPLAY_NAME = "マーキュリーインテリジェンス株式会社";
// The signature is part of the body in the sheet tab 資料設定 (not fixed here). Only this first line is fixed.
var FIRST_LINE = "お心当たりがない場合は、このメールを破棄してください";
var URL_PLACEHOLDER = "{{資料URL}}";
var ALLOWED_URL_PREFIXES = ["https://drive.google.com/", "https://docs.google.com/"];
var TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
var turnstileSkipped = false; // set per request by doPost

var INDUSTRY_KEY_PATTERN = /^[a-z]{1,20}$/;
var EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
var CONSENT_VERSION_PATTERN = /^v[0-9]+-[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function now_() {
  return new Date();
}

function jst_(date, pattern) {
  return Utilities.formatDate(date, "Asia/Tokyo", pattern);
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return reply_({ ok: false, error: "post_only" });
}

function doPost(e) {
  var raw = e && e.postData ? String(e.postData.contents || "") : "";
  if (raw.length === 0 || raw.length > MAX_BODY_CHARS) return reply_({ ok: false, error: "invalid" });
  var body;
  try {
    body = JSON.parse(raw);
  } catch (err) {
    return reply_({ ok: false, error: "invalid" });
  }
  if (body === null || typeof body !== "object") return reply_({ ok: false, error: "invalid" });

  var email = typeof body.email === "string" ? body.email.trim() : "";
  var industryKey = typeof body.industry === "string" ? body.industry : "";
  if (!INDUSTRY_KEY_PATTERN.test(industryKey)) return reply_({ ok: false, error: "invalid" });
  if (email.length === 0 || email.length > 254 || !EMAIL_PATTERN.test(email)) return reply_({ ok: false, error: "invalid" });
  if (body.consent !== true) return reply_({ ok: false, error: "invalid" });
  if (typeof body.consentVersion !== "string" || !CONSENT_VERSION_PATTERN.test(body.consentVersion)) return reply_({ ok: false, error: "invalid" });

  // Trap field filled, or sent faster than a person can: answer as if it worked, record nothing.
  var openedAt = typeof body.openedAt === "number" ? body.openedAt : NaN;
  var trapFilled = typeof body.website === "string" && body.website.trim() !== "";
  if (trapFilled || !(now_().getTime() - openedAt >= MIN_FILL_MS)) return reply_({ ok: true, result: "sent" });

  var token = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
  var verified = verifyTurnstile_(token);
  if (verified !== "ok" && verified !== "skipped") return reply_({ ok: false, error: verified });
  turnstileSkipped = verified === "skipped";

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return reply_({ ok: false, error: "busy" });
  try {
    return handle_(industryKey, email, body.consentVersion);
  } finally {
    lock.releaseLock();
  }
}

// "ok", "skipped" (test mode, see below), "turnstile" (the check failed) or "config" (our setup is incomplete).
// Test mode: only the exact value "skip" in the script property TURNSTILE_MODE skips the check (default and any other value: required).
// All other limits (trap field, fill time, duplicates, daily caps) still apply, and every staff notice says the check was skipped.
function verifyTurnstile_(token) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("TURNSTILE_MODE") === "skip") return "skipped";
  var secret = props.getProperty("TURNSTILE_SECRET");
  if (!secret) return "config";
  if (token.length === 0 || token.length > 2048) return "turnstile";
  try {
    var res = UrlFetchApp.fetch(TURNSTILE_VERIFY_URL, {
      method: "post",
      payload: { secret: secret, response: token },
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) return "turnstile";
    return JSON.parse(res.getContentText()).success === true ? "ok" : "turnstile";
  } catch (err) {
    return "turnstile";
  }
}

function handle_(industryKey, email, consentVersion) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var setting = findSetting_(ss, industryKey);
  if (setting === null) return reply_({ ok: false, error: "unknown_industry" });

  var log = getLogSheet_(ss);
  var rows = readRows_(log);
  var nowDate = now_();
  var today = jst_(nowDate, "yyyy-MM-dd");
  var address = email.toLowerCase();

  // The same industry and address within 10 minutes: answered like a success, no new row (a double click or a retry).
  var cutoff = jst_(new Date(nowDate.getTime() - DUPLICATE_WINDOW_MS), "yyyy-MM-dd HH:mm:ss");
  for (var i = rows.length - 1; i >= 0; i--) {
    if (rows[i][COL.time] < cutoff) break;
    if (rows[i][COL.industry] === setting.name && String(rows[i][COL.email]).toLowerCase() === address) return reply_({ ok: true, result: "duplicate" });
  }

  var rowsToday = 0;
  var sentToday = 0;
  var alreadySent = false;
  for (var j = 0; j < rows.length; j++) {
    var isToday = String(rows[j][COL.time]).slice(0, 10) === today;
    if (isToday) rowsToday++;
    if (rows[j][COL.sent] === STATE_SENT) {
      if (isToday) sentToday++;
      if (String(rows[j][COL.email]).toLowerCase() === address) alreadySent = true;
    }
  }

  if (rowsToday >= MAX_ROWS_PER_DAY) {
    notifyLimitOnce_(today, "受付の件数が1日の上限（" + MAX_ROWS_PER_DAY + "件）に達しました。これ以降の請求はシートに残りません。");
    return reply_({ ok: false, error: "busy" });
  }

  var state;
  var reason = "";
  if (alreadySent) {
    state = STATE_DUPLICATE;
    reason = "同じメールアドレスへは送付済みのため、送っていません。";
  } else if (sentToday >= MAX_AUTO_MAILS_PER_DAY || MailApp.getRemainingDailyQuota() < MIN_MAIL_QUOTA) {
    state = STATE_HELD;
    reason = "自動送付が1日の上限（" + MAX_AUTO_MAILS_PER_DAY + "通）に達したため、送っていません。";
  } else {
    var outcome = sendMaterial_(setting, email);
    state = outcome.ok ? STATE_SENT : STATE_FAILED;
    reason = outcome.ok ? "" : "資料のメールを送れませんでした（" + outcome.why + "）。";
  }

  var notice = notifyStaff_(setting.name, email, state, reason, today);
  appendRow_(log, [jst_(nowDate, "yyyy-MM-dd HH:mm:ss"), setting.name, email, consentVersion, state, notice]);

  if (state === STATE_SENT || state === STATE_DUPLICATE) return reply_({ ok: true, result: state === STATE_SENT ? "sent" : "duplicate" });
  return reply_({ ok: true, result: "held" });
}

function findSetting_(ss, key) {
  var sheet = ss.getSheetByName(SETTINGS_SHEET);
  if (sheet === null || sheet.getLastRow() < 2) return null;
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === key) {
      return { key: key, name: String(values[i][1]), url: String(values[i][2]), subject: String(values[i][3]), body: String(values[i][4]) };
    }
  }
  return null;
}

function getLogSheet_(ss) {
  var sheet = ss.getSheetByName(LOG_SHEET);
  if (sheet === null) {
    sheet = ss.insertSheet(LOG_SHEET);
    sheet.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER]);
  }
  return sheet;
}

function readRows_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, LOG_HEADER.length).getValues();
}

// Text-format cells: a value that starts with "=" is stored as text, never run as a formula.
function appendRow_(sheet, row) {
  var range = sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length);
  range.setNumberFormat("@");
  range.setValues([row]);
}

// Never throws; returns { ok, why } with a short reason that holds no address or link.
function sendMaterial_(setting, email) {
  var allowed = false;
  for (var i = 0; i < ALLOWED_URL_PREFIXES.length; i++) {
    if (setting.url.indexOf(ALLOWED_URL_PREFIXES[i]) === 0) allowed = true;
  }
  if (!allowed) return { ok: false, why: "資料のURLが未設定、または許可されていない形です" };
  if (setting.body.indexOf(URL_PLACEHOLDER) < 0) return { ok: false, why: "本文に " + URL_PLACEHOLDER + " がありません" };
  if (setting.subject.trim() === "") return { ok: false, why: "件名が空です" };
  var text = FIRST_LINE + "\n\n" + setting.body.split(URL_PLACEHOLDER).join(setting.url);
  try {
    MailApp.sendEmail({ to: email, subject: setting.subject.replace(/[\r\n]+/g, " "), body: text, name: DISPLAY_NAME });
    return { ok: true, why: "" };
  } catch (err) {
    return { ok: false, why: "メール送信でエラーが出ました" };
  }
}

// One notification per request; a held request (limit) notifies only the first time each day.
function notifyStaff_(industryName, email, state, reason, today) {
  if (state === STATE_HELD) {
    if (!claimDailyNotice_("held-" + today)) return "同日に通知済み";
  }
  var needsAction = state === STATE_HELD || state === STATE_FAILED;
  var subject = (needsAction ? "【要対応】" : "") + "【資料請求】" + industryName;
  var lines = ["業種: " + industryName, "メールアドレス: " + email, "自動送付: " + state];
  if (reason !== "") lines.push("", reason);
  if (state === STATE_HELD) lines.push("今日の以降の請求は、通知せずシートにだけ残ります。");
  if (turnstileSkipped) lines.push("", "※ 試験用の設定（TURNSTILE_MODE=skip）で、Turnstile の確認を飛ばして受け付けました。");
  return mailStaff_(subject, lines.join("\n"));
}

function notifyLimitOnce_(today, message) {
  if (!claimDailyNotice_("rows-" + today)) return;
  mailStaff_("【要対応】【資料請求】上限に達しました", message);
}

// True the first time a key is claimed; the keys carry the JST date, so each day starts fresh.
function claimDailyNotice_(key) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("NOTICE_" + key) !== null) return false;
  props.setProperty("NOTICE_" + key, "1");
  return true;
}

function mailStaff_(subject, text) {
  var to = PropertiesService.getScriptProperties().getProperty("NOTIFY_TO");
  if (!to) return "宛先未設定";
  try {
    MailApp.sendEmail({ to: to, subject: subject, body: text, name: DISPLAY_NAME });
    return "送信済み";
  } catch (err) {
    return "失敗";
  }
}
