/**
 * Legal entity details for /privacy, /terms and /refund.
 *
 * TODO(Ojus): fill every placeholder below with the real registered
 * details before launch, and have the three pages reviewed by a lawyer.
 * This is the ONLY file that needs editing — all legal pages read from
 * here. Do not invent company details.
 */
export const LEGAL = {
  /** Registered legal name of the entity operating GQR. */
  entityName: "[LEGAL ENTITY NAME — TO BE FILLED]",
  /** Registered office address. */
  entityAddress: "[REGISTERED ADDRESS — TO BE FILLED]",
  /** Grievance officer name (DPDP Act / IT Rules contact). */
  grievanceOfficerName: "[GRIEVANCE OFFICER NAME — TO BE FILLED]",
  /** Grievance / privacy contact email. */
  grievanceEmail: "[GRIEVANCE EMAIL — TO BE FILLED]",
  /** General support email. */
  supportEmail: "[SUPPORT EMAIL — TO BE FILLED]",
  /** City whose courts have jurisdiction, e.g. "Pune, Maharashtra". */
  jurisdiction: "[CITY, STATE — TO BE FILLED]",
  /** Date these drafts were last updated. Bump on every edit. */
  lastUpdated: "26 December 2026",
  /** True while placeholders remain / lawyer review is pending. */
  isDraft: true,
} as const;
