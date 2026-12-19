// DOM wiring of the request page. The rules themselves are in lp.js (tested in Node).
import { buildRequest, getIndustry, interpretResponse, isValidEmail, looksAutomated, parseIndustryKey } from "./lp.js";

const config = JSON.parse(document.getElementById("config").textContent);
const t = config.texts;
const root = document.getElementById("root");
const openedAt = Date.now();
const SEND_TIMEOUT_MS = 15000;

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "text") node.textContent = value;
    else node.setAttribute(name, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function renderNotFound() {
  document.title = t.notFoundTitle + " | Mercury AI";
  root.replaceChildren(el("h1", { class: "lp-title", text: t.notFoundTitle }));
}

function renderDone(title, text, note) {
  const heading = el("h2", { class: "lp-done-title", tabindex: "-1", text: title });
  const parts = [heading, el("p", { class: "lp-done-text", text })];
  if (note) parts.push(el("p", { class: "lp-note lp-done-note", text: note }));
  root.querySelector(".lp-form")?.remove();
  (root.querySelector(".lp-main") ?? root).append(el("div", { class: "lp-done" }, parts));
  heading.focus();
}

function loadTurnstile(container, onToken) {
  if (config.turnstileSiteKey === "") return;
  const script = el("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", async: "", defer: "" });
  script.addEventListener("load", () => {
    window.turnstile.render(container, {
      sitekey: config.turnstileSiteKey,
      callback: onToken,
      size: "flexible", // fits a 360px phone; the default 300px box does not
      "expired-callback": () => onToken(""),
      "error-callback": () => onToken(""),
    });
  });
  document.head.append(script);
}

async function postToGas(body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    // text/plain keeps this a "simple" request: no CORS preflight, and the web app's JSON answer is readable.
    const response = await fetch(config.gasUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
      redirect: "follow",
      signal: controller.signal,
    });
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function renderForm(industryKey, industry) {
  document.title = industry.title.join(" ") + " | Mercury AI";
  let token = "";
  let sending = false;

  const emailInput = el("input", { id: "lp-email", name: "email", type: "email", autocomplete: "email", inputmode: "email", required: "" });
  const fieldError = el("p", { id: "lp-email-error", class: "lp-field-error", role: "alert" });
  const trap = el("input", { name: "website", tabindex: "-1", autocomplete: "off" });
  const consentBox = el("input", { type: "checkbox", id: "lp-consent" });
  const privacyLink = el("a", { href: config.privacyUrl, target: "_blank", rel: "noopener noreferrer", "aria-label": t.privacyLinkLabel + "（新しいタブで開きます）", text: t.privacyLinkLabel });
  const sendError = el("p", { class: "lp-error", role: "alert" });
  // aria-disabled, not disabled: the button keeps focus and Enter in the email field still answers (it says what is missing).
  const consentHint = el("p", { id: "lp-consent-hint", class: "lp-note", text: t.consentNeeded });
  const submit = el("button", { type: "submit", class: "lp-submit", "aria-disabled": "true", "aria-describedby": "lp-consent-hint", text: t.submit });
  const turnstileBox = el("div");

  const form = el("form", { class: "lp-form", novalidate: "" }, [
    el("div", { class: "lp-field" }, [el("label", { for: "lp-email", text: t.emailLabel }), emailInput, fieldError]),
    el("div", { class: "lp-hp", inert: "" }, [el("label", {}, ["website", trap])]),
    el("div", { class: "lp-consent" }, [
      el("label", {}, [consentBox, el("span", { text: config.consent.label })]),
      el("p", { class: "lp-note" }, [privacyLink]),
    ]),
    turnstileBox,
    sendError,
    consentHint,
    submit,
  ]);

  // The cover is set per industry (industry.cover.image). While it is empty, only the frame is drawn.
  const cover = el("div", { class: "lp-cover", role: "img", "aria-label": industry.cover.alt });
  if (industry.cover.image !== "") cover.append(el("img", { src: industry.cover.image, alt: "" }));

  root.replaceChildren(
    cover,
    el("div", { class: "lp-main" }, [
      el("h1", { class: "lp-title" }, industry.title.map((line) => el("span", { class: "lp-line", text: line }))),
      el("p", { class: "lp-lead" }, industry.lead.map((line) => el("span", { class: "lp-line", text: line }))),
      form,
    ]),
  );

  loadTurnstile(turnstileBox, (value) => {
    token = value;
  });

  const setSending = (value) => {
    sending = value;
    submit.textContent = value ? t.sending : t.submit;
    submit.setAttribute("aria-disabled", String(value || !consentBox.checked));
  };
  consentBox.addEventListener("change", () => {
    submit.setAttribute("aria-disabled", String(sending || !consentBox.checked));
    consentHint.hidden = consentBox.checked; // the hint only matters while the box is empty
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    if (!consentBox.checked) {
      consentBox.focus(); // the hint under the box says what is missing
      return;
    }
    sendError.textContent = "";
    if (!isValidEmail(emailInput.value)) {
      fieldError.textContent = t.emailError;
      emailInput.setAttribute("aria-invalid", "true");
      emailInput.setAttribute("aria-describedby", "lp-email-error");
      emailInput.focus();
      return;
    }
    fieldError.textContent = "";
    emailInput.removeAttribute("aria-invalid");
    emailInput.removeAttribute("aria-describedby");

    if (looksAutomated({ website: trap.value, openedAt, now: Date.now() })) {
      renderDone(t.successTitle, t.successText, t.spamNote); // fake success: nothing is sent
      return;
    }
    if (config.turnstileSiteKey !== "" && token === "") {
      sendError.textContent = t.verifyWait;
      return;
    }
    setSending(true);
    try {
      const body = buildRequest({
        industry: industryKey,
        email: emailInput.value,
        consentVersion: config.consent.version,
        turnstileToken: token,
        website: trap.value,
        openedAt,
      });
      const outcome = interpretResponse(await postToGas(body));
      if (outcome === "success") renderDone(t.successTitle, t.successText, t.spamNote);
      else if (outcome === "held") renderDone(t.heldTitle, t.heldText);
      else throw new Error("rejected");
    } catch {
      sendError.textContent = t.sendError;
      setSending(false);
      submit.focus();
      if (window.turnstile) window.turnstile.reset();
      token = "";
    }
  });
}

const key = parseIndustryKey(location.search);
const industry = getIndustry(config, key);
if (industry === null) renderNotFound();
else renderForm(key, industry);
