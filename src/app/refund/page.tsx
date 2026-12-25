import type { Metadata } from "next";
import { H2, LegalPage, P, UL } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Refund & Cancellation · GQR",
  description: "Cancellation and refund terms for GQR business subscriptions.",
};

export default function RefundPage() {
  return (
    <LegalPage
      title="Refund & Cancellation Policy"
      intro="This policy covers GQR business subscriptions only. GQR does not sell food, services or products to customers and does not process shop payments, so customer purchases are refunded (if at all) by the shop directly, under the shop's own policy."
    >
      <H2>Plans this applies to</H2>
      <UL
        items={[
          "Free trial — 14 days, no payment, nothing to refund. If you do not convert to a paid plan, the business simply expires at trial end.",
          "Founding — ₹1,000 per year.",
          "Standard — ₹2,499 per year.",
        ]}
      />
      <P>
        Subscriptions are currently activated and renewed manually by the
        platform team after payment is confirmed outside the app; there is
        no in-app payment gateway yet. Keep your payment reference — it
        speeds up any refund.
      </P>

      <H2>30-day money-back guarantee</H2>
      <P>
        If GQR is not right for your business, tell us within{" "}
        <strong>30 days of your first paid subscription starting</strong> and
        we will refund the subscription fee in full to the original payment
        method, no questions asked. This applies once per business, to the
        first paid plan.
      </P>

      <H2>Cancellation after 30 days</H2>
      <UL
        items={[
          "You may cancel at any time by emailing us from your registered email. Cancellation stops renewal; your business stays live until the end of the paid period.",
          "Annual plans cancelled after the 30-day window are not refunded pro-rata for the unused period, except where we are at fault (below) or the law requires it.",
          "Renewals: if you cancel before a renewal payment is made, nothing is charged. If a renewal was paid by mistake, tell us within 7 days and we will refund it if the renewed period has not been materially used.",
        ]}
      />

      <H2>When we refund outside the window</H2>
      <UL
        items={[
          "Duplicate or erroneous charges by us — refunded in full.",
          "Prolonged platform outage or a defect on our side that makes the core service unusable for your business and that we cannot fix in reasonable time — pro-rata refund for the affected period.",
          "If we discontinue GQR or your plan before its term ends — pro-rata refund for the unused period.",
        ]}
      />

      <H2>What is not refundable</H2>
      <UL
        items={[
          "Suspension or termination for breach of the Terms of Service (for example stamp fraud, review incentivisation, or spam) — no refund for the remaining period.",
          "WhatsApp message costs already incurred on your behalf, and any third-party costs (printing standees, etc.).",
          "Customer stamp balances or unredeemed rewards — these are the shop's obligation to its customers, not a GQR balance.",
        ]}
      />

      <H2>How to request a refund</H2>
      <P>
        Email {LEGAL.supportEmail} from your registered email with your
        business name and payment reference. Approved refunds are processed
        to the original payment method within{" "}
        <strong>7–10 business days</strong> of approval; bank timelines may
        add a few days. We will confirm by email once processed.
      </P>
      <P>
        Grievances about refunds: {LEGAL.grievanceOfficerName},{" "}
        {LEGAL.grievanceEmail}, {LEGAL.entityName}, {LEGAL.entityAddress}.
      </P>
    </LegalPage>
  );
}
