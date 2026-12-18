# app-mercury-lp

Static landing pages served by GitHub Pages. **Public repository: never put secrets, PDF links, mail bodies, or personal names here.**

Current state: spike only. `index.html` posts to a Google Apps Script (GAS) web app to verify the browser round trip (CORS). `gas/spike.gs` is the matching test script.

## Planned domain

`docs.mercury-ai.jp` (decided 2026-12-18; `lp.mercury-ai.jp` is reserved for LP Loop).
Note: as of 2026-12-18 `docs.mercury-ai.jp` already has a CNAME to `ghs.google.com`. Find out what uses it before changing DNS.

## Rules to carry over if this moves to LP Loop

### Consent
- Label: 「資料の送付と、関連するご案内のためにメールアドレスを利用することに同意します」
- Version recorded with every request: `v1-2026-12-18`. Change the wording => bump the version, and update the test that pins the wording to the version.
- The page sends the version; the sheet stores it in the column 「同意の文言の版」.

### Form
- Email address only, plus the consent checkbox (button disabled until ticked), a honeypot field, and a Turnstile token.
- Industry is chosen by URL parameter (`?i=auto`); the browser sends only the industry key. Names, titles, mail subject/body and PDF links live in the sheet tab 「資料設定」, never in this repo.
- After submit: 「受け付けました」「ご入力いただいたメールアドレスに、まもなく資料が届きます」. If the daily limit or a failure stopped the mail: 「受け付けました。担当より改めてご連絡します」. A duplicate address shows the normal success text (no address enumeration).

### Automatic document mail (done by GAS)
- Sender address: the owner account of the GAS; display name 「マーキュリーインテリジェンス株式会社」.
- Body: first line 「お心当たりがない場合は、このメールを破棄してください」; signature 「マーキュリーインテリジェンス株式会社 ソリューション部」; the rest and the PDF link come from 「資料設定」.
- The PDF link must start with `https://drive.google.com/` or `https://docs.google.com/`.
- The same address receives the mail only once, across all industries, for all time.
- At most 30 automatic mails per day (day = Japan time, 0:00 boundary). Over the limit: do not send, record 「上限で止めた」, and notify staff (limit notice: at most 1 per day).
- Sheet column 「自動送付」: 送った / 上限で止めた / 重複 / 失敗.
- Staff notification subject: `【要対応】【資料請求】<業種名>` with the reason when no mail was sent.
- Turnstile is verified inside GAS (mandatory). The GAS URL is public, so every limit is enforced in GAS, not in the browser.
- Check `MailApp.getRemainingDailyQuota()`; treat a low quota as the limit.

### Publishing
- Secret path: the site is deployed under `/<secret>/` by a GitHub Actions workflow; the string lives only in the Actions secret.
- Fonts: Noto Sans JP subset (used characters only) stored in the repo.
- Page head: noindex, nofollow, referrer no-referrer.
