import {
  TEMPLATE_VARS,
  templateVarsError,
  providerTemplateName,
  type SendResult,
  type SendTemplateInput,
  type WhatsAppProvider,
} from "./types";

/**
 * MSG91 WhatsApp template sender. SERVER ONLY.
 *
 * Uses MSG91's WhatsApp outbound template API with the platform's single
 * integrated number. NOTE: exact request/response shapes must be verified
 * against the live MSG91 account docs during onboarding (docs/WHATSAPP.md)
 * — this follows MSG91's published bulk template format and fails honestly
 * (never reports a fake send) when unconfigured or rejected.
 */
const ENDPOINT =
  "https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/";

export class Msg91Provider implements WhatsAppProvider {
  readonly name = "msg91";

  private authKey() {
    return process.env.MSG91_AUTH_KEY?.trim() || null;
  }
  private integratedNumber() {
    // MSG91 expects digits only, country code included, no '+'.
    const raw = process.env.MSG91_WHATSAPP_NUMBER?.trim() || "";
    return raw.replace(/\D/g, "") || null;
  }

  isConfigured() {
    return Boolean(this.authKey() && this.integratedNumber());
  }

  configProblem() {
    if (!this.authKey()) return "MSG91_AUTH_KEY is not set";
    if (!this.integratedNumber()) return "MSG91_WHATSAPP_NUMBER is not set";
    return null;
  }

  async sendTemplate(input: SendTemplateInput): Promise<SendResult> {
    const varsError = templateVarsError(input.templateKey, input.vars);
    if (varsError) return { ok: false, error: varsError, retryable: false };
    const problem = this.configProblem();
    if (problem)
      return { ok: false, error: `WhatsApp not configured: ${problem}`, retryable: false };

    const components: Record<string, { type: "text"; value: string }> = {};
    TEMPLATE_VARS[input.templateKey].forEach((name, i) => {
      components[`body_${i + 1}`] = {
        type: "text",
        value: String(input.vars[name] ?? ""),
      };
    });
    // Authentication templates carry the code in a copy-code button too.
    if (input.templateKey === "otp_login") {
      components["button_1"] = { type: "text", value: String(input.vars.code ?? "") };
    }

    const body = {
      integrated_number: this.integratedNumber(),
      content_type: "template",
      payload: {
        messaging_product: "whatsapp",
        type: "template",
        template: {
          name: providerTemplateName(input.templateKey),
          language: {
            code: process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "en",
            policy: "deterministic",
          },
          ...(process.env.MSG91_TEMPLATE_NAMESPACE?.trim()
            ? { namespace: process.env.MSG91_TEMPLATE_NAMESPACE.trim() }
            : {}),
          to_and_components: [
            { to: [input.toPhoneE164.replace(/\D/g, "")], components },
          ],
        },
      },
    };

    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", authkey: this.authKey()! },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      return {
        ok: false,
        error: `MSG91 request failed: ${e instanceof Error ? e.message : "network error"}`,
        retryable: true,
      };
    }
    const raw: unknown = await res.json().catch(() => null);
    const record = (raw ?? {}) as Record<string, unknown>;
    if (!res.ok || record.type === "error" || record.status === "error") {
      return {
        ok: false,
        error: `MSG91 rejected send (HTTP ${res.status}): ${JSON.stringify(raw).slice(0, 300)}`,
        retryable: res.status >= 500 || res.status === 429,
        raw,
      };
    }
    const id =
      (typeof record.request_id === "string" && record.request_id) ||
      (typeof record.message_id === "string" && record.message_id) ||
      null;
    return { ok: true, providerMessageId: id, raw };
  }
}
