// Spike only: echoes the request so the browser round trip can be verified.
// No sheet, no mail, no secrets.
function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: "bad_json" });
  }
  return out_({ ok: true, echo: body.ping || null, receivedAt: new Date().toISOString() });
}

function doGet() {
  return out_({ ok: true, method: "GET" });
}
