/* Optional "Did this help?" card for the NOLA Atlas sites. One tag:
     <script src="https://nolaatlas.com/feedback-widget.js" data-site="flood" defer></script>
   Hidden unless GET https://nolaatlas.com/api/feedback/health answers {ok:true}. Shown at most
   once per page per device. Posts yes/no and optional notes; never a query string. */
(function () {
  "use strict";

  var SITES = { atlas: 1, flood: 1, schools: 1, people: 1 };
  var MAX_NOTE = 500;
  var STORE = "nola-feedback-widget";
  var API_DEFAULT = "https://nolaatlas.com/api/feedback";
  var STYLE_ID = "nola-feedback-widget-style";

  var CSS =
    ".nola-feedback-widget{--nfw-bg:#10151f;--nfw-alt:#161c29;--nfw-border:#222a3a;--nfw-text:#c4cedd;" +
    "--nfw-bright:#eef2f8;--nfw-dim:#9ba7ba;--nfw-gold:#d4922a;--nfw-on-gold:#0a0e17;--nfw-radius:12px;" +
    "--nfw-sans:Inter,system-ui,'Segoe UI',Roboto,sans-serif;box-sizing:border-box;max-width:720px;" +
    "margin:16px auto;padding:16px 18px;background:var(--nfw-bg);color:var(--nfw-text);" +
    "border:1px solid var(--nfw-border);border-radius:var(--nfw-radius);font:14px/1.5 var(--nfw-sans);" +
    "box-shadow:0 1px 2px rgba(0,0,0,.3),0 8px 24px rgba(0,0,0,.18)}" +
    ".nola-feedback-widget *,.nola-feedback-widget *:before,.nola-feedback-widget *:after{box-sizing:border-box}" +
    ".nola-feedback-widget-head{display:flex;align-items:center;justify-content:space-between;gap:12px}" +
    ".nola-feedback-widget h2{margin:0;font-size:13px;font-weight:600;color:var(--nfw-bright);letter-spacing:-.01em}" +
    ".nola-feedback-widget-dismiss{appearance:none;background:none;border:none;color:var(--nfw-dim);cursor:pointer;" +
    "font-size:22px;line-height:1;padding:0;min-width:44px;min-height:44px}" +
    ".nola-feedback-widget-dismiss:hover{color:var(--nfw-bright)}" +
    ".nola-feedback-widget-choices{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}" +
    ".nola-feedback-widget button.nfw-btn,.nola-feedback-widget button.nfw-primary{appearance:none;cursor:pointer;" +
    "min-height:44px;font:550 13px/1.2 var(--nfw-sans)}" +
    ".nola-feedback-widget button.nfw-btn{background:var(--nfw-bg);border:1px solid var(--nfw-border);" +
    "color:var(--nfw-dim);border-radius:999px;padding:7px 16px}" +
    ".nola-feedback-widget button.nfw-primary{border:none;border-radius:8px;background:var(--nfw-gold);" +
    "color:var(--nfw-on-gold);padding:10px 24px;font-weight:600}" +
    ".nola-feedback-widget button:disabled{opacity:.6;cursor:not-allowed}" +
    ".nola-feedback-widget label{display:block;font-size:13px;font-weight:600;color:var(--nfw-bright);margin:8px 0 6px}" +
    ".nola-feedback-widget label span{font-weight:450;color:var(--nfw-dim)}" +
    ".nola-feedback-widget textarea{display:block;width:100%;min-height:88px;resize:vertical;" +
    "background:var(--nfw-alt);color:var(--nfw-bright);border:1px solid var(--nfw-border);border-radius:8px;" +
    "padding:10px 12px;font:inherit;font-size:14px}" +
    ".nola-feedback-widget textarea:focus,.nola-feedback-widget button:focus-visible{" +
    "outline:2px solid var(--nfw-gold);outline-offset:2px}" +
    ".nola-feedback-widget-honey{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}" +
    ".nola-feedback-widget-note{margin:10px 0 0;font-size:13px;color:var(--nfw-dim)}" +
    ".nola-feedback-widget-error{margin:8px 0 0;font-size:13px;color:var(--nfw-bright)}" +
    "@media (prefers-color-scheme:light){.nola-feedback-widget{--nfw-bg:#fff;--nfw-alt:#f1f3f7;--nfw-border:#e2e6ee;" +
    "--nfw-text:#3a4356;--nfw-bright:#16202f;--nfw-dim:#5b6679;--nfw-gold:#8c5c06;--nfw-on-gold:#fff;" +
    "box-shadow:0 1px 2px rgba(22,32,47,.05),0 6px 20px rgba(22,32,47,.06)}}" +
    "html[data-theme=light] .nola-feedback-widget{--nfw-bg:#fff;--nfw-alt:#f1f3f7;--nfw-border:#e2e6ee;" +
    "--nfw-text:#3a4356;--nfw-bright:#16202f;--nfw-dim:#5b6679;--nfw-gold:#8c5c06;--nfw-on-gold:#fff;" +
    "box-shadow:0 1px 2px rgba(22,32,47,.05),0 6px 20px rgba(22,32,47,.06)}" +
    "html[data-theme=dark] .nola-feedback-widget{--nfw-bg:#10151f;--nfw-alt:#161c29;--nfw-border:#222a3a;" +
    "--nfw-text:#c4cedd;--nfw-bright:#eef2f8;--nfw-dim:#9ba7ba;--nfw-gold:#d4922a;--nfw-on-gold:#0a0e17;" +
    "box-shadow:0 1px 2px rgba(0,0,0,.3),0 8px 24px rgba(0,0,0,.18)}}";

  function currentScript() {
    if (document.currentScript) return document.currentScript;
    var list = document.querySelectorAll('script[src*="feedback-widget"]');
    return list[list.length - 1] || null;
  }

  function siteOf(script) {
    var raw = ((script && script.getAttribute("data-site")) || "").trim().toLowerCase();
    if (SITES[raw]) return raw;
    var host = (location.hostname || "").toLowerCase();
    if (host.indexOf("flood.") === 0) return "flood";
    if (host.indexOf("schools.") === 0) return "schools";
    if (host.indexOf("people.") === 0) return "people";
    return "atlas";
  }

  function pagePath() {
    var path = location.pathname || "/";
    return path.split("?")[0].split("#")[0] || "/";
  }

  function storeKey(site, page, slug) {
    return site + "|" + page + (slug ? "|" + slug : "");
  }

  function readMap() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE) || "{}");
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  }

  function alreadyAsked(key) {
    return Boolean(key && readMap()[key]);
  }

  function rememberAsked(key) {
    if (!key) return;
    try {
      var map = readMap();
      map[key] = 1;
      var keys = Object.keys(map);
      if (keys.length > 200) {
        for (var i = 0; i < keys.length - 200; i++) delete map[keys[i]];
      }
      localStorage.setItem(STORE, JSON.stringify(map));
    } catch {
      /* private mode: the prompt may show again next visit */
    }
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function mountPoint(script) {
    var sel = script && script.getAttribute("data-mount");
    if (sel) {
      var named = document.querySelector(sel);
      if (named) return named;
    }
    var existing = document.getElementById("nola-feedback") || document.querySelector("[data-nola-feedback]");
    if (existing) return existing;
    var host = document.createElement("div");
    host.id = "nola-feedback";
    var footer = document.querySelector("footer");
    if (footer && footer.parentNode) footer.parentNode.insertBefore(host, footer);
    else document.body.appendChild(host);
    return host;
  }

  function analyticsAllowed() {
    if (typeof window.gtag !== "function") return false;
    if (navigator.globalPrivacyControl) return false;
    var host = location.hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return false;
    return true;
  }

  function trackSubmit(helpful, site) {
    if (!analyticsAllowed()) return;
    window.gtag("event", "feedback_submit", { helpful: helpful, site: site });
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "className") node.className = attrs[k];
        else if (k === "text") node.textContent = attrs[k];
        else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
        else if (attrs[k] != null) node.setAttribute(k, attrs[k]);
      });
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function clip(value) {
    return String(value || "")
      // Same control-character strip as the Worker (handler.js cleanText).
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .trim()
      .slice(0, MAX_NOTE);
  }

  function start(script) {
    var site = siteOf(script);
    var page = pagePath();
    var slug = ((script && script.getAttribute("data-slug")) || "").trim().slice(0, 200);
    var parish = ((script && script.getAttribute("data-parish")) || "").trim().toLowerCase();
    var zip = ((script && script.getAttribute("data-zip")) || "").trim();
    var api = ((script && script.getAttribute("data-endpoint")) || API_DEFAULT).replace(/\/$/, "");
    var key = storeKey(site, page, slug);
    if (alreadyAsked(key)) return;

    fetch(api + "/health", { cache: "no-store" })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (body) {
        if (!body || body.ok !== true) return;
        if (alreadyAsked(key)) return;
        render(mountPoint(script), { site: site, page: page, slug: slug, parish: parish, zip: zip, api: api, key: key });
      })
      .catch(function () {
        /* Worker down: leave the page as it was */
      });
  }

  function render(host, cfg) {
    injectStyle();
    host.innerHTML = "";
    var titleId = "nola-feedback-title";
    var decidingId = "nola-feedback-deciding";
    var wishId = "nola-feedback-wish";
    var honeyId = "nola-feedback-website";
    var phase = "ask";
    var helpful = null;
    var busy = false;
    var decidingText = "";
    var wishText = "";
    var honeyText = "";
    var errorText = "";

    var card = el("aside", { className: "nola-feedback-widget", "aria-labelledby": titleId });
    host.appendChild(card);

    function paint() {
      card.innerHTML = "";
      var head = el("div", { className: "nola-feedback-widget-head" }, [
        el("h2", { id: titleId, text: phase === "thanks" ? "Thanks" : "Did this help?" }),
      ]);
      if (phase !== "thanks") {
        head.appendChild(
          el("button", {
            type: "button",
            className: "nola-feedback-widget-dismiss",
            "aria-label": "Dismiss feedback",
            text: "×",
            onClick: dismiss,
          })
        );
      }
      card.appendChild(head);

      if (phase === "ask") {
        card.appendChild(
          el("div", { className: "nola-feedback-widget-choices" }, [
            el("button", {
              type: "button",
              className: "nfw-btn",
              text: "Yes",
              onClick: function () {
                helpful = "yes";
                phase = "note";
                paint();
              },
            }),
            el("button", {
              type: "button",
              className: "nfw-btn",
              text: "No",
              onClick: function () {
                helpful = "no";
                phase = "note";
                paint();
              },
            }),
          ])
        );
      }

      if (phase === "note") {
        var deciding = el("textarea", { id: decidingId, rows: "3", maxlength: String(MAX_NOTE) });
        deciding.value = decidingText;
        var wish = el("textarea", { id: wishId, rows: "3", maxlength: String(MAX_NOTE) });
        wish.value = wishText;
        var honey = el("input", {
          id: honeyId,
          type: "text",
          name: "website",
          tabindex: "-1",
          autocomplete: "off",
        });
        honey.value = honeyText;
        deciding.addEventListener("input", function () {
          decidingText = deciding.value;
        });
        wish.addEventListener("input", function () {
          wishText = wish.value;
        });
        honey.addEventListener("input", function () {
          honeyText = honey.value;
        });
        var err = el("p", { className: "nola-feedback-widget-error", role: "alert", text: errorText });
        err.hidden = !errorText;
        var sendBtn = el("button", { type: "submit", className: "nfw-primary", text: "Send" });
        var skipBtn = el("button", {
          type: "button",
          className: "nfw-btn",
          text: "Skip",
          onClick: function () {
            send("", "", "");
          },
        });
        var form = el("form", { className: "nola-feedback-widget-form" }, [
          el("label", { for: decidingId }, [
            document.createTextNode("What were you deciding? "),
            el("span", { text: "(optional)" }),
          ]),
          deciding,
          el("label", { for: wishId }, [
            document.createTextNode("What data do you wish we had? "),
            el("span", { text: "(optional)" }),
          ]),
          wish,
          el("div", { className: "nola-feedback-widget-honey", "aria-hidden": "true" }, [
            el("label", { for: honeyId, text: "Website" }),
            honey,
          ]),
          err,
          el("div", { className: "nola-feedback-widget-choices" }, [sendBtn, skipBtn]),
        ]);
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          send(deciding.value, wish.value, honey.value);
        });
        if (busy) {
          deciding.disabled = true;
          wish.disabled = true;
          sendBtn.disabled = true;
          skipBtn.disabled = true;
        }
        card.appendChild(form);
      }

      if (phase === "thanks") {
        card.appendChild(el("p", { className: "nola-feedback-widget-note", text: "Thanks. That helps us improve the site." }));
      }
    }

    function dismiss() {
      rememberAsked(cfg.key);
      host.innerHTML = "";
    }

    function send(deciding, wish, website) {
      if (!helpful || busy) return;
      busy = true;
      paint();
      var payload = {
        helpful: helpful,
        deciding: clip(deciding),
        data_wish: clip(wish),
        site: cfg.site,
        page: cfg.page,
        website: String(website || ""),
      };
      if (cfg.site === "atlas") {
        if (cfg.parish === "jefferson" || cfg.parish === "orleans") payload.parish = cfg.parish;
        if (cfg.slug) payload.slug = cfg.slug;
        if (/^\d{5}$/.test(cfg.zip)) payload.zip = cfg.zip;
      }
      errorText = "";
      fetch(cfg.api + "/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      })
        .then(function (res) {
          if (!res.ok) throw new Error("unavailable");
          trackSubmit(helpful, cfg.site);
          rememberAsked(cfg.key);
          phase = "thanks";
          busy = false;
          paint();
        })
        .catch(function () {
          busy = false;
          errorText = "Couldn't send that just now. Try again in a moment.";
          paint();
        });
    }

    paint();
  }

  function boot() {
    start(currentScript());
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
