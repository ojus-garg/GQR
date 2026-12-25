import { Msg91Provider } from "./msg91";
import type { WhatsAppProvider } from "./types";

export * from "./types";

/** The active provider. Swap here (e.g. Meta Cloud API) — nothing else
 *  in the app knows which provider sends. */
let provider: WhatsAppProvider | null = null;
export function whatsappProvider(): WhatsAppProvider {
  provider ??= new Msg91Provider();
  return provider;
}

export function isWhatsAppConfigured() {
  return whatsappProvider().isConfigured();
}
