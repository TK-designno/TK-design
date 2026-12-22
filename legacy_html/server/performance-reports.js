// performance reports. Dependencies are resolved when an operation runs.
const { sendHubMail } = require("../js/hub-mail");

module.exports = function createFeature(context) {
  return {
    getPagespeedApiKey(...args) {
      return function getPagespeedApiKey() {
        return String(
          process.env.PAGESPEED_API_KEY ||
            process.env.GOOGLE_PAGESPEED_API_KEY ||
            process.env.PAGESPEEDONLINE_API_KEY ||
            process.env.VITE_PAGESPEED_API_KEY ||
            "",
        ).trim();
      }.apply(this, args);
    },

    normalizePagespeedUrl(...args) {
      const { PUBLIC_HOSTNAME_REGEX } = context;
      return function normalizePagespeedUrl(raw = "") {
        const trimmed = String(raw || "").trim();

        if (!trimmed) {
          const error = new Error("URL mangler.");
          error.code = "missing_url";
          throw error;
        }

        const withProtocol = /^https?:\/\//i.test(trimmed)
          ? trimmed
          : `https://${trimmed}`;
        let parsedUrl;

        try {
          parsedUrl = new URL(withProtocol);
        } catch (error) {
          const nextError = new Error("URL-en er ugyldig.");
          nextError.code = "invalid_url";
          throw nextError;
        }

        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
          const error = new Error("Kun http og https er støttet.");
          error.code = "invalid_url";
          throw error;
        }

        const hostname = String(parsedUrl.hostname || "").replace(/\.$/, "");
        if (!PUBLIC_HOSTNAME_REGEX.test(hostname)) {
          const error = new Error("URL-en må være et offentlig domene.");
          error.code = "invalid_url";
          throw error;
        }

        parsedUrl.hash = "";
        return parsedUrl.toString();
      }.apply(this, args);
    },

    mapPagespeedUpstreamError(...args) {
      return function mapPagespeedUpstreamError(message = "", statusCode = 0) {
        const normalizedMessage = String(message || "");

        if (
          statusCode === 429 ||
          /quota exceeded|resource_exhausted|rate_limit_exceeded/i.test(
            normalizedMessage,
          )
        ) {
          return {
            httpStatus: 503,
            code: "quota_exceeded",
            error: "Google PageSpeed-kvoten er brukt opp akkurat nå.",
          };
        }

        if (
          /API_KEY_INVALID|API key not valid|key not valid/i.test(
            normalizedMessage,
          )
        ) {
          return {
            httpStatus: 503,
            code: "invalid_api_key",
            error: "Google PageSpeed API-nøkkelen er ugyldig.",
          };
        }

        if (
          /SERVICE_DISABLED|API has not been used|is not enabled|PERMISSION_DENIED/i.test(
            normalizedMessage,
          )
        ) {
          return {
            httpStatus: 503,
            code: "api_not_configured",
            error: "Google PageSpeed API er ikke aktivert for denne nøkkelen.",
          };
        }

        if (
          /INVALID_ARGUMENT|Unable to resolve host|Requested URL is not available|DNS|ERR_NAME_NOT_RESOLVED|could not resolve/i.test(
            normalizedMessage,
          )
        ) {
          return {
            httpStatus: 400,
            code: "invalid_url",
            error:
              "URL-en kunne ikke analyseres. Sjekk at domenet finnes og er offentlig tilgjengelig.",
          };
        }

        return {
          httpStatus: 502,
          code: "pagespeed_request_failed",
          error: "Kunne ikke hente Lighthouse-data fra Google akkurat nå.",
        };
      }.apply(this, args);
    },

    clampSpeedTestScore(...args) {
      return function clampSpeedTestScore(value) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
          return 0;
        }

        return Math.max(0, Math.min(100, Math.round(numeric)));
      }.apply(this, args);
    },

    normalizeSingleSpeedTestReport(...args) {
      const { clampSpeedTestScore } = context;
      return function normalizeSingleSpeedTestReport(payload) {
        if (!payload || typeof payload !== "object") {
          return null;
        }

        const analyzedUrl = String(payload.analyzedUrl || "").trim();
        const requestedUrl =
          String(payload.requestedUrl || "").trim() ||
          (analyzedUrl ? `https://${analyzedUrl}` : "");
        const summary = String(payload.summary || "").trim();
        const strategy = payload.strategy === "desktop" ? "desktop" : "mobile";
        const fetchedAtRaw = String(payload.fetchedAt || "").trim();
        let fetchedAt = null;

        if (fetchedAtRaw) {
          const parsedDate = new Date(fetchedAtRaw);
          if (!Number.isNaN(parsedDate.getTime())) {
            fetchedAt = parsedDate.toISOString();
          }
        }

        if (!analyzedUrl || !requestedUrl) {
          return null;
        }

        const scores = {
          performance: clampSpeedTestScore(payload.scores?.performance),
          accessibility: clampSpeedTestScore(payload.scores?.accessibility),
          bestPractices: clampSpeedTestScore(payload.scores?.bestPractices),
          seo: clampSpeedTestScore(payload.scores?.seo),
        };

        const metrics = Array.isArray(payload.metrics)
          ? payload.metrics
              .slice(0, 8)
              .map((metric) => {
                const label = String(metric?.label || "").trim();
                const title = String(metric?.title || "").trim();
                const value = String(metric?.value || "").trim();
                const description = String(metric?.description || "").trim();

                if (!label || !title || !value) {
                  return null;
                }

                return {
                  label: label.slice(0, 60),
                  title: title.slice(0, 120),
                  value: value.slice(0, 80),
                  description: description.slice(0, 240),
                };
              })
              .filter(Boolean)
          : [];

        const topFixes = Array.isArray(payload.topFixes)
          ? payload.topFixes
              .slice(0, 5)
              .map((fix) => {
                const title = String(fix?.title || "").trim();
                const description = String(fix?.description || "").trim();

                if (!title || !description) {
                  return null;
                }

                return {
                  title: title.slice(0, 120),
                  description: description.slice(0, 280),
                };
              })
              .filter(Boolean)
          : [];

        return {
          analyzedUrl: analyzedUrl.slice(0, 255),
          requestedUrl: requestedUrl.slice(0, 2048),
          strategy,
          fetchedAt,
          summary: summary.slice(0, 1200),
          scores,
          metrics,
          topFixes,
        };
      }.apply(this, args);
    },

    normalizeSpeedTestReportPayload(...args) {
      const { normalizeSingleSpeedTestReport } = context;
      return function normalizeSpeedTestReportPayload(payload = {}) {
        if (!payload || typeof payload !== "object") {
          return null;
        }

        // Check if we have both strategies
        if (payload.mobile || payload.desktop) {
          const mobile = normalizeSingleSpeedTestReport(payload.mobile);
          const desktop = normalizeSingleSpeedTestReport(payload.desktop);

          if (!mobile && !desktop) {
            return null;
          }

          return { mobile, desktop };
        }

        return normalizeSingleSpeedTestReport(payload);
      }.apply(this, args);
    },

    normalizeSpeedTestRecipientEmail(...args) {
      return function normalizeSpeedTestRecipientEmail(rawValue) {
        const normalizedEmail = String(rawValue || "")
          .trim()
          .toLowerCase();
        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!normalizedEmail) {
          return {
            valid: false,
            code: "missing_recipient_email",
            error: "Legg inn en e-postadresse før rapporten kan sendes.",
          };
        }

        if (!emailPattern.test(normalizedEmail)) {
          return {
            valid: false,
            code: "invalid_recipient_email",
            error: "E-postadressen er ikke gyldig.",
          };
        }

        return {
          valid: true,
          value: normalizedEmail,
        };
      }.apply(this, args);
    },

    sendSpeedTestReportNotification(...args) {
      const { getFetch } = context;
      return async function sendSpeedTestReportNotification(
        reportPayload,
        recipientEmail,
      ) {
        return sendHubMail(await getFetch(), {
          kind: "speed-report",
          to: String(recipientEmail || "").trim().toLowerCase(),
          report: reportPayload,
        });
      }.apply(this, args);
    },
  };
};
