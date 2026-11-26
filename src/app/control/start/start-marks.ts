import { ATTR_CAMPAIGN_FIELD, ATTR_SOURCE_FIELD, ATTR_STORAGE_KEY, INTERNAL_FIELD, INTERNAL_STORAGE_KEY } from "@/app/_lib/analytics/funnel";

/**
 * Issue #297: adds the funnel attribution and the internal mark to the /start
 * post. Inline in the served page, ahead of the form, because the form is a
 * plain POST that can be sent before React loads: an effect would be too late.
 * The `formdata` event fires for a native post and for React's own
 * `new FormData(form)`, so one listener covers both. With JavaScript off it
 * never runs: the server counts the request as direct, and marks it internal
 * itself when the post went to `/start?internal=1` (issue #305, middleware).
 *
 * Before the landing is stored (`markOnLanding`), the raw tags are read from
 * the address; the server cleans them (`attributionFromForm`). Nothing raw is
 * stored here.
 */
export const START_MARKS_SCRIPT = `(function () {
  try {
    var flag = new URLSearchParams(location.search).get("internal");
    if (flag === "1") localStorage.setItem("${INTERNAL_STORAGE_KEY}", "1");
    if (flag === "0") localStorage.removeItem("${INTERNAL_STORAGE_KEY}");
  } catch (e) {}
  function attribution() {
    try {
      var kept = JSON.parse(sessionStorage.getItem("${ATTR_STORAGE_KEY}"));
      if (kept && typeof kept.campaign === "string" && typeof kept.source === "string") return kept;
    } catch (e) {}
    var q = new URLSearchParams(location.search);
    var source = q.get("utm_source") || "";
    if (source && q.get("utm_medium")) source += "/" + q.get("utm_medium");
    if (!source && document.referrer) {
      try {
        var host = new URL(document.referrer).hostname.replace(/^www\\./, "");
        if (host !== location.hostname.replace(/^www\\./, "")) source = host;
      } catch (e) {}
    }
    return { campaign: q.get("utm_campaign") || "", source: source };
  }
  function internal() {
    var flag = new URLSearchParams(location.search).get("internal");
    if (flag === "1") return true;
    if (flag === "0") return false;
    try {
      return localStorage.getItem("${INTERNAL_STORAGE_KEY}") === "1";
    } catch (e) {
      return false;
    }
  }
  document.addEventListener("formdata", function (event) {
    if (!event.target.matches("form.st-form")) return;
    var attr = attribution();
    event.formData.set("${ATTR_CAMPAIGN_FIELD}", attr.campaign);
    event.formData.set("${ATTR_SOURCE_FIELD}", attr.source);
    if (internal()) event.formData.set("${INTERNAL_FIELD}", "1");
  });
})();`;
