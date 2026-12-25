import type { Metadata } from "next";
import { H2, LegalPage, P, UL } from "@/components/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy · GQR",
  description: "How GQR collects, uses and protects personal data under India's DPDP Act, 2023.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro={`GQR is a digital menu and loyalty-stamp platform for local food businesses and salons in India, operated by ${LEGAL.entityName} ("GQR", "we"). This policy explains what personal data we handle, why, and the choices you have, in line with the Digital Personal Data Protection Act, 2023 ("DPDP Act").`}
    >
      <H2>1. Who is responsible for your data</H2>
      <P>
        Under the DPDP Act, a <strong>Data Fiduciary</strong> decides why and
        how personal data is processed; a <strong>Data Processor</strong>{" "}
        processes it on the fiduciary&apos;s behalf. On GQR the roles split
        by context:
      </P>
      <UL
        items={[
          <>
            <strong>The business (shop) is the Data Fiduciary</strong> for its
            customer relationship data — who its customers are, their stamp
            balances, visit history and marketing consent for that shop. The
            shop decides its loyalty rules, rewards and offers.
          </>,
          <>
            <strong>GQR is the Data Processor</strong> for that shop data: we
            store and process it only to run the menu, stamp card, counter
            approvals and WhatsApp messages the shop has configured.
          </>,
          <>
            <strong>GQR is the Data Fiduciary</strong> for platform-level
            data we decide on ourselves: business owner accounts,
            subscriptions, platform security, abuse prevention and support.
          </>,
        ]}
      />
      <P>
        A customer&apos;s data is kept separate per shop. Joining one
        shop&apos;s stamp card does not share your data with any other shop
        on GQR, and balances never merge across shops.
      </P>

      <H2>2. What we collect</H2>
      <UL
        items={[
          <>
            <strong>Customers:</strong> mobile number (used to sign in with a
            WhatsApp one-time code — no password), name if you choose to add
            one, stamp requests and approvals, stamp balance and transaction
            ledger per shop, reward redemptions, marketing consent choices
            per shop, and message delivery status. Browsing a shop&apos;s
            public menu needs no account and collects no identity data.
          </>,
          <>
            <strong>Business owners:</strong> name, email, login credentials
            (passwords are hashed by our auth provider, never stored in plain
            text), business details you publish (name, address, phone,
            hours, menu/services, photos, offers, Google review and social
            links), subscription plan and status, and counter PIN settings
            (PINs are stored only as secure hashes).
          </>,
          <>
            <strong>Technical data:</strong> basic logs needed to run and
            secure the service (timestamps, error and audit events, request
            metadata). We do not sell personal data, and we do not run
            third-party advertising trackers on shop or customer pages.
          </>,
        ]}
      />
      <P>
        GQR does <strong>not</strong> process customer payments. There is no
        ordering, checkout, UPI collection, billing or POS in GQR, so we
        never see your bank, card or UPI details. Any payment for food or
        services happens directly between you and the shop, outside GQR.
      </P>

      <H2>3. Why we use it</H2>
      <UL
        items={[
          "To show the shop's menu/services and run its stamp card: verifying your mobile number, recording approved visits, tracking balances and redemptions in an append-only ledger.",
          "To send WhatsApp messages you have a basis to receive (see Section 4).",
          "To operate owner accounts, subscriptions, approvals and platform administration.",
          "To keep the platform secure: rate limits, fraud and abuse prevention (for example stamp-rule enforcement), audit logs and debugging.",
          "To comply with law, including tax and accounting records for subscriptions.",
        ]}
      />

      <H2>4. WhatsApp messages and consent</H2>
      <P>
        All GQR WhatsApp messages come from one central platform number and
        always identify the shop they relate to. There are three kinds:
      </P>
      <UL
        items={[
          <>
            <strong>Authentication:</strong> the one-time code you request to
            sign in. Sent only when you ask for it.
          </>,
          <>
            <strong>Utility:</strong> confirmations about your own activity —
            stamp added, reward unlocked, reward redeemed.
          </>,
          <>
            <strong>Marketing:</strong> offers and win-back messages from a
            shop. These are sent <strong>only</strong> if you have explicitly
            opted in to marketing from that specific shop. Consent is
            per-shop: opting in to one shop never opts you in to another.
            Consent is checked both when a message is queued and again when
            it is sent.
          </>,
        ]}
      />
      <P>
        You can withdraw marketing consent at any time by replying{" "}
        <strong>STOP</strong> on WhatsApp or using the consent toggle on the
        shop page / My Cards. Withdrawing consent never affects your stamps
        or rewards. Consent and withdrawal timestamps are recorded.
      </P>

      <H2>5. Google reviews</H2>
      <P>
        Shop pages may show a Google review button, visible to everyone. GQR
        never offers stamps, rewards or any incentive in exchange for a
        review, and shops are prohibited from doing so through GQR.
      </P>

      <H2>6. Who we share data with</H2>
      <UL
        items={[
          <>
            <strong>The shop you interacted with</strong> sees its own
            customers&apos; names/numbers, stamp activity and consent status
            — nothing about your activity at other shops.
          </>,
          <>
            <strong>Service providers (processors)</strong> that run the
            platform for us: cloud database/hosting (Supabase, Vercel) and
            the WhatsApp messaging provider (MSG91, delivering via Meta&apos;s
            WhatsApp platform). They process data only to provide those
            services.
          </>,
          <>
            <strong>Legal requirements:</strong> where disclosure is required
            by Indian law or a lawful order.
          </>,
        ]}
      />
      <P>We do not sell or rent personal data to anyone.</P>

      <H2>7. Retention, export and deletion</H2>
      <UL
        items={[
          "Customer loyalty records are kept while the shop is active on GQR and your card exists, because balances and the ledger are the record of what you have earned. Stamp ledger entries are append-only and are not edited.",
          "One-time codes expire in minutes and are stored only as hashes. Security and audit logs are kept for a limited period for abuse investigation.",
          "Business owners can export their business data on request, and data is deleted or anonymised after account closure once legal retention (such as tax records) no longer applies.",
          "Customers can ask for their data to be corrected or erased. Erasure removes your identity and cards; where a shop must retain transaction records by law, only the minimum required is kept.",
        ]}
      />

      <H2>8. Your rights under the DPDP Act</H2>
      <P>
        As a Data Principal you have the right to access a summary of your
        personal data, have it corrected or erased, withdraw consent (with
        effect going forward), nominate another person to exercise your
        rights in case of death or incapacity, and raise a grievance. To
        exercise any of these, contact our grievance officer below. For
        shop-relationship data we may route the request to the relevant shop
        as Data Fiduciary and support them in responding.
      </P>

      <H2>9. Security</H2>
      <P>
        Tenant isolation is enforced in the database with row-level
        security, so one shop cannot read another shop&apos;s customers,
        menus or rewards. Sessions for counter devices and customers are
        narrowly scoped and revocable. Secrets are server-only, OTPs and
        PINs are stored hashed, and loyalty balances can never be edited
        directly from a browser. No system is perfectly secure, but these
        controls are designed so a failure in one shop does not expose
        another.
      </P>

      <H2>10. Children</H2>
      <P>
        GQR accounts are for adults. A customer must be 18 or older, or use
        the service with a parent/guardian&apos;s consent, consistent with
        the DPDP Act&apos;s protections for children.
      </P>

      <H2>11. Changes and contact</H2>
      <P>
        We will update this page when practices change and revise the
        &ldquo;last updated&rdquo; date. Material changes affecting consent
        will be communicated before they take effect.
      </P>
      <P>
        Grievance officer: {LEGAL.grievanceOfficerName},{" "}
        {LEGAL.entityName}, {LEGAL.entityAddress}. Email:{" "}
        {LEGAL.grievanceEmail}. We aim to acknowledge grievances promptly
        and resolve them within the timelines the DPDP Act prescribes. If
        unresolved, you may complain to the Data Protection Board of India.
      </P>
    </LegalPage>
  );
}
