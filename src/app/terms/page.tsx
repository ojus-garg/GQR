import type { Metadata } from "next";
import { H2, LegalPage, P, UL } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Service · GQR",
  description: "Terms for businesses and customers using the GQR menu and loyalty platform.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro={`These terms govern use of GQR, a digital menu and loyalty-stamp platform for food/drink businesses and salons in India, operated by ${LEGAL.entityName} ("GQR", "we"). By registering a business or using a stamp card you agree to these terms and our Privacy Policy.`}
    >
      <H2>1. What GQR is — and is not</H2>
      <P>
        GQR gives a business a public page (menu or service catalogue,
        offers, hours, directions, review link) behind one QR code, plus
        visit-based loyalty stamps: a customer requests a stamp, the shop
        counter approves it, and stamps accumulate toward rewards the shop
        defines.
      </P>
      <P>
        GQR is <strong>not</strong> a point-of-sale, billing, ordering or
        payment product. We do not take orders, collect UPI/card payments,
        issue invoices for shop sales, manage bookings, or hold customer
        money. All sales and payments happen directly between the shop and
        its customer, outside GQR.
      </P>

      <H2>2. Business accounts</H2>
      <UL
        items={[
          "You must be 18+, authorised to represent the business, and provide accurate registration details. One account holder is responsible for everything done under the account, including counter PIN use.",
          "New businesses start as pending and go live only after platform approval. We may reject, suspend or remove a business that misuses the platform, with reasons where practical.",
          "Keep login credentials and the counter PIN confidential. Tell us immediately if you suspect unauthorised access; changing the PIN revokes live counter sessions.",
          "You are responsible for your published content: menu/service names, prices, photos, offers and reward terms must be accurate, lawful, and yours to publish. Prices and offers on your page are your commitment to your customers.",
        ]}
      />

      <H2>3. Loyalty rules</H2>
      <UL
        items={[
          "One approved visit equals one stamp. Platform guardrails apply: food/drink businesses may allow up to 2 stamps per customer per day with at least a 1-hour gap; salons default to 1 stamp per day. Stamp requests expire after 5 minutes if the counter does not act.",
          "Eligibility is enforced by the platform server-side. Attempts to farm stamps, approve your own requests dishonestly, or manipulate balances are grounds for suspension.",
          "Rewards are defined and honoured by the shop, not by GQR. A redeemed reward is the shop's obligation to fulfil. Stamp balances are recorded in an append-only ledger; corrections are made as adjustment entries with a reason, never by editing history.",
          "If a shop leaves GQR or is suspended, its stamp cards stop working. Shops should give customers reasonable notice and honour outstanding rewards where practical; GQR is not liable for unredeemed stamps.",
        ]}
      />

      <H2>4. Reviews and marketing conduct</H2>
      <UL
        items={[
          "No incentives for Google reviews: neither GQR nor shops may offer stamps, rewards, discounts or anything of value in exchange for a review, or selectively route only happy customers to review. The review button is shown to everyone equally.",
          "WhatsApp marketing (offers, win-back) may only be sent to customers who explicitly opted in to that shop, and must stop on opt-out (including STOP replies). Utility messages (stamp/reward confirmations) and sign-in codes are not marketing and must not be used to promote.",
          "No spam, fake customers, purchased lists, or messaging people who have not interacted with your shop through GQR.",
        ]}
      />

      <H2>5. Subscriptions and pricing</H2>
      <UL
        items={[
          "Plans: a free trial (14 days), Founding at ₹1,000 per year, and Standard at ₹2,499 per year, unless a different price is shown to you in writing at signup. Prices are in INR; applicable taxes (GST) are as stated on the invoice.",
          "Founding pricing is an early-adopter price for the first businesses; whether it renews at the same rate will be confirmed in writing at signup — do not assume lifetime pricing unless we have said so explicitly.",
          "Subscriptions are currently assigned and renewed manually by the platform team (no in-app payment gateway). Your plan, start and expiry are visible in your dashboard.",
          "If a subscription lapses, the business may be moved to expired status: the public page and stamp collection stop until renewal. We will give reasonable notice before expiry where practical.",
          "Refunds and cancellation are covered in our Refund & Cancellation policy.",
        ]}
      />

      <H2>6. Acceptable use</H2>
      <P>
        Do not use GQR to break the law, infringe others&apos; rights,
        publish misleading prices or health claims, harass customers,
        attempt to access another business&apos;s data, probe or overload
        the platform, or reverse-engineer it to build a competing service
        from our non-public systems. We may rate-limit, suspend or terminate
        accounts that do.
      </P>

      <H2>7. Customer terms (short version)</H2>
      <UL
        items={[
          "Your stamp card is personal to your mobile number and separate for each shop. Keep your phone secure — anyone with your signed-in session can request stamps and redemptions.",
          "Stamps have no cash value, cannot be transferred or sold, and can only be redeemed for the reward the shop has defined, while that shop is active on GQR.",
          "The shop, not GQR, is responsible for its food/services, prices, offers and reward fulfilment. Raise quality or billing issues with the shop directly.",
        ]}
      />

      <H2>8. Availability and changes</H2>
      <P>
        GQR is provided on an &ldquo;as available&rdquo; basis. We work to
        keep it fast and reliable (including counter realtime updates), but
        we do not guarantee uninterrupted service, and maintenance or
        provider outages (hosting, WhatsApp) can occur. We may change
        features or these terms; material changes will be notified in the
        dashboard or by email/WhatsApp before they take effect, and
        continued use after that means acceptance.
      </P>

      <H2>9. Liability</H2>
      <P>
        To the maximum extent permitted by Indian law: GQR is not liable for
        a shop&apos;s products, services, pricing, offers or reward
        fulfilment; for lost profits or indirect losses; or for WhatsApp
        delivery failures outside our control. Our total liability to a
        business is capped at the subscription fees that business paid us in
        the 12 months before the claim. Nothing in these terms limits
        liability that cannot be limited by law.
      </P>

      <H2>10. Suspension and termination</H2>
      <P>
        You may close your business account at any time by contacting us;
        access continues to the end of the paid period unless you ask
        otherwise. We may suspend or terminate for breach of these terms,
        non-payment, fraud, or legal requirement. On closure, business data
        can be exported on request within a reasonable window, after which
        it is deleted or anonymised subject to legal retention.
      </P>

      <H2>11. Governing law</H2>
      <P>
        These terms are governed by the laws of India. Courts at{" "}
        {LEGAL.jurisdiction} have exclusive jurisdiction, subject to any
        consumer-protection rights that cannot be waived.
      </P>
      <P>
        Questions: {LEGAL.supportEmail}. Grievances:{" "}
        {LEGAL.grievanceOfficerName}, {LEGAL.grievanceEmail},{" "}
        {LEGAL.entityName}, {LEGAL.entityAddress}.
      </P>
    </LegalPage>
  );
}
