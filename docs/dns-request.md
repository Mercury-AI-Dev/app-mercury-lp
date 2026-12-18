# DNS request: request.mercury-ai.jp (Xserver)

Paste the text below to the colleague who manages the Xserver DNS. It holds no secret.

---

件名: request.mercury-ai.jp の DNS レコード追加のお願い（Xserver）

お疲れさまです。資料請求ページを GitHub Pages で公開するため、Xserver の DNS に CNAME を1つ追加してください。

## 追加するレコード（1件だけ）

| 項目 | 値 |
|---|---|
| 種別 | CNAME |
| ホスト名 | request.mercury-ai.jp（入力欄が「request」だけのときは `request`） |
| 内容（向け先） | mercury-ai-dev.github.io |
| TTL | 3600（既定のまま） |

末尾のドットは、画面の指示に従ってください（`mercury-ai-dev.github.io.` で入る画面もあります）。

## 事前に確認済みのこと（2026-12-18、こちらで調べました）

- `request.mercury-ai.jp` の専用レコードは、今はありません。
- `*.mercury-ai.jp` のワイルドカードの A レコードが、Xserver の IP（85.131.213.181）を指しています。専用の CNAME を足せば、そちらが優先されるはずです。
- CAA レコード（証明書の発行の制限）は、ありません。
- もし Xserver 側に `request` の A・AAAA・TXT・CNAME のどれかがあって、CNAME と同時に置けない画面になったら、削除せずに、こちらへ教えてください。

## 触らないもの

`docs.mercury-ai.jp`、メール関係（MX・SPF・DKIM・DMARC）、その他すべての既存レコード。

## 追加したあとの確認

反映には、数分から数時間かかります。次のコマンドで、向け先が `mercury-ai-dev.github.io` になっていれば完了です。

```
nslookup -type=CNAME request.mercury-ai.jp
```

完了したら、こちらへ連絡をください。GitHub 側の設定（独自ドメインの登録と HTTPS）は、こちらで行います。

## 任意（あとで頼むかもしれないもの）

GitHub の組織設定でドメインの所有確認（Verified domain）をするときは、GitHub の画面に TXT レコード（ホスト名 `_github-pages-challenge-Mercury-AI-Dev` で始まるもの）の値が出ます。その値が出たら、改めて依頼します。今は不要です。

---

## For the repository owner (not part of the request)

After the colleague confirms the CNAME:
1. Repository Settings > Pages > Custom domain: `request.mercury-ai.jp`, then wait for the certificate and tick "Enforce HTTPS".
2. Do this only after the Actions deployment is in place (see README); a custom domain on the old branch-based spike would publish the spike page.
