/**
 * Dotloop canonical field alias table.
 *
 * Maps well-known canonical field names to the exact raw header strings that
 * appear in real Dotloop CSV exports. Handles:
 *   (a) optional columns that exist in some exports but not others
 *   (b) the same concept appearing in multiple columns that can disagree in value
 *   (c) composite address columns that must be parsed to extract granular sub-fields
 *
 * This module is intentionally isolated from the upload pipeline. Wire it in
 * when the FieldMapper and csvParser are updated (a later task).
 */

// ---------------------------------------------------------------------------
// Core types
// ---------------------------------------------------------------------------

export interface CanonicalFieldCandidate {
  /** Exact raw header string as it appears in a Dotloop CSV export */
  header: string;
  /**
   * Lower priority number = preferred when multiple candidates are present
   * and don't conflict. When candidates DISAGREE in value, do NOT
   * auto-resolve — surface to the user (see detectFieldConflicts).
   */
  priority: number;
  /**
   * If true, this header requires special parsing (e.g. composite address
   * field) rather than a direct value copy.
   */
  requiresCompositeParsing?: 'address1' | 'address2';
}

export interface CanonicalField {
  /**
   * Matches the existing DotloopRecord field name where one exists;
   * otherwise a new descriptive name (reconciliation with DotloopRecord
   * happens when we wire this in, not now).
   */
  canonicalName: string;
  /** Human-readable label for UI display */
  label: string;
  type: 'string' | 'number' | 'date' | 'boolean' | 'string[]';
  candidates: CanonicalFieldCandidate[];
}

/**
 * A single parsed CSV row: header string → raw cell value string.
 * Keys are the exact header strings from the uploaded file.
 */
export type ParsedRow = Record<string, string>;

// ---------------------------------------------------------------------------
// Canonical field map
// ---------------------------------------------------------------------------

export const DOTLOOP_FIELD_MAP: CanonicalField[] = [
  {
    canonicalName: 'loopViewId',
    label: 'Loop View ID',
    type: 'string',
    candidates: [
      { header: 'Loop View', priority: 1 },
    ],
  },
  {
    canonicalName: 'loopId',
    label: 'Loop ID',
    type: 'string',
    candidates: [
      { header: 'Loop ID', priority: 1 },
    ],
  },
  // NOTE: Loop View and Loop ID are DISTINCT identifiers. In real data they
  // can differ (e.g. Loop View=305673529, Loop ID=76037754). Do not conflate.
  {
    canonicalName: 'loopName',
    label: 'Loop Name',
    type: 'string',
    candidates: [
      { header: 'Loop Name', priority: 1 },
    ],
  },
  {
    canonicalName: 'loopStatus',
    label: 'Loop Status',
    type: 'string',
    candidates: [
      { header: 'Loop Status', priority: 1 },
    ],
  },
  {
    canonicalName: 'complianceStatus',
    label: 'Compliance Status',
    type: 'string',
    candidates: [
      { header: 'Compliance Status', priority: 1 },
    ],
  },
  {
    canonicalName: 'tags',
    label: 'Tags',
    type: 'string[]',
    candidates: [
      { header: 'Tags', priority: 1 },
    ],
  },
  {
    canonicalName: 'createdDate',
    label: 'Created Date',
    type: 'date',
    candidates: [
      { header: 'Created Date', priority: 1 },
    ],
  },
  {
    canonicalName: 'closingDate',
    label: 'Closing Date',
    type: 'date',
    candidates: [
      { header: 'Closing Date', priority: 1 },
      { header: 'Contract Dates / Closing Date', priority: 2 },
    ],
  },
  {
    canonicalName: 'expirationDate',
    label: 'Expiration Date',
    type: 'date',
    candidates: [
      { header: 'Expiration Date', priority: 1 },
      { header: 'Listing Information / Expiration Date', priority: 2 },
    ],
  },
  {
    canonicalName: 'listingDate',
    label: 'Listing Date',
    type: 'date',
    candidates: [
      { header: 'Listing Date', priority: 1 },
      { header: 'Listing Information / Listing Date', priority: 2 },
    ],
  },
  {
    canonicalName: 'joinedDate',
    label: 'Joined Date',
    type: 'date',
    candidates: [
      { header: 'Joined Date', priority: 1 },
    ],
  },
  {
    canonicalName: 'offerDate',
    label: 'Offer Date',
    type: 'date',
    candidates: [
      { header: 'Offer Date', priority: 1 },
    ],
  },
  {
    canonicalName: 'occupancyDate',
    label: 'Occupancy Date',
    type: 'date',
    candidates: [
      { header: 'Offer Dates / Occupancy Date', priority: 1 },
    ],
  },
  {
    canonicalName: 'contractAgreementDate',
    label: 'Contract Agreement Date',
    type: 'date',
    candidates: [
      { header: 'Contract Dates / Contract Agreement Date', priority: 1 },
    ],
  },
  {
    canonicalName: 'address',
    label: 'Address',
    type: 'string',
    candidates: [
      { header: 'Address', priority: 1 },
      { header: 'Property Address / Full Address', priority: 2 },
    ],
  },
  {
    canonicalName: 'price',
    label: 'Price',
    type: 'number',
    candidates: [
      { header: 'Price', priority: 1 },
    ],
  },
  {
    canonicalName: 'currentPrice',
    label: 'Current Price',
    type: 'number',
    candidates: [
      { header: 'Listing Information / Current Price', priority: 1 },
    ],
  },
  // NOTE: top-level "Price" and "Listing Information / Current Price" can DISAGREE
  // (e.g. Price=0 for an active lead, Current Price=599900 for the actual listing).
  // These are two separate canonical fields — do not merge them.
  {
    canonicalName: 'createdBy',
    label: 'Created By',
    type: 'string',
    candidates: [
      { header: 'Created By', priority: 1 },
    ],
  },
  {
    canonicalName: 'createdByAdmin',
    label: 'Created By Admin',
    type: 'boolean',
    candidates: [
      { header: 'Created By Admin', priority: 1 },
    ],
  },
  {
    canonicalName: 'agents',
    label: 'Agents',
    type: 'string',
    candidates: [
      { header: 'Agents', priority: 1 },
    ],
  },
  {
    canonicalName: 'earnestMoney',
    label: 'Earnest Money Amount',
    type: 'number',
    candidates: [
      { header: 'Financials / Earnest Money Amount', priority: 1 },
    ],
  },
  {
    canonicalName: 'earnestMoneyHeldBy',
    label: 'Earnest Money Held By',
    type: 'string',
    candidates: [
      { header: 'Financials / Earnest Money Held By', priority: 1 },
    ],
  },
  {
    canonicalName: 'salePrice',
    label: 'Sale Price',
    type: 'number',
    candidates: [
      { header: 'Financials / Purchase/Sale Price', priority: 1 },
      // "Sale Price" appears as a direct column in many non-Dotloop MLS exports.
      { header: 'Sale Price', priority: 2 },
    ],
  },
  {
    canonicalName: 'commissionRate',
    label: 'Commission Rate',
    type: 'number',
    candidates: [
      { header: 'Financials / Sale Commission Rate', priority: 1 },
    ],
  },
  {
    canonicalName: 'buySideCommission',
    label: 'Buy Side Commission ($)',
    type: 'number',
    candidates: [
      { header: 'Financials / Sale Commission Split $ - Buy Side', priority: 1 },
    ],
  },
  {
    canonicalName: 'sellSideCommission',
    label: 'Sell Side Commission ($)',
    type: 'number',
    candidates: [
      { header: 'Financials / Sale Commission Split $ - Sell Side', priority: 1 },
    ],
  },
  {
    canonicalName: 'buySideCommissionPct',
    label: 'Buy Side Commission (%)',
    type: 'number',
    candidates: [
      { header: 'Financials / Sale Commission Split % - Buy Side', priority: 1 },
    ],
  },
  {
    canonicalName: 'sellSideCommissionPct',
    label: 'Sell Side Commission (%)',
    type: 'number',
    candidates: [
      { header: 'Financials / Sale Commission Split % - Sell Side', priority: 1 },
    ],
  },
  {
    canonicalName: 'commissionTotal',
    label: 'Commission Total',
    type: 'number',
    candidates: [
      { header: 'Financials / Sale Commission Total', priority: 1 },
    ],
  },
  {
    canonicalName: 'originalPrice',
    label: 'Original Price',
    type: 'number',
    candidates: [
      { header: 'Listing Information / Original Price', priority: 1 },
    ],
  },
  {
    canonicalName: 'hoaDues',
    label: "HOA Dues",
    type: 'number',
    candidates: [
      { header: "Listing Information / Homeowner's Association Dues", priority: 1 },
    ],
  },
  {
    canonicalName: 'propertyExcludes',
    label: 'Property Excludes',
    type: 'string',
    candidates: [
      { header: 'Listing Information / Property Excludes', priority: 1 },
    ],
  },
  {
    canonicalName: 'remarks',
    label: 'Remarks',
    type: 'string',
    candidates: [
      { header: 'Listing Information / Remarks', priority: 1 },
    ],
  },
  {
    canonicalName: 'legalDescription',
    label: 'Legal Description',
    type: 'string',
    candidates: [
      { header: 'Geographic Description / Legal Description', priority: 1 },
    ],
  },
  {
    canonicalName: 'leadSource',
    label: 'Lead Source',
    type: 'string',
    candidates: [
      { header: 'Lead Source / Lead Source', priority: 1 },
      { header: 'Referral / LEAD SOURCE', priority: 2 },
    ],
  },
  {
    canonicalName: 'referralPercentage',
    label: 'Referral %',
    type: 'number',
    candidates: [
      { header: 'Referral / Referral %', priority: 1 },
    ],
  },
  {
    canonicalName: 'referralSource',
    label: 'Referral Source',
    type: 'string',
    candidates: [
      { header: 'Referral / Referral Source', priority: 1 },
    ],
  },
  {
    canonicalName: 'bathrooms',
    label: 'Bathrooms',
    type: 'number',
    candidates: [
      { header: 'Property / Bathrooms', priority: 1 },
    ],
  },
  {
    canonicalName: 'bedrooms',
    label: 'Bedrooms',
    type: 'number',
    candidates: [
      { header: 'Property / Bedrooms', priority: 1 },
    ],
  },
  {
    canonicalName: 'lotSize',
    label: 'Lot Size',
    type: 'number',
    candidates: [
      { header: 'Property / Lot Size', priority: 1 },
    ],
  },
  {
    canonicalName: 'squareFootage',
    label: 'Square Footage',
    type: 'number',
    candidates: [
      { header: 'Property / Square Footage', priority: 1 },
    ],
  },
  {
    canonicalName: 'propertyType',
    label: 'Property Type',
    type: 'string',
    candidates: [
      { header: 'Property / Type', priority: 1 },
    ],
  },
  {
    canonicalName: 'yearBuilt',
    label: 'Year Built',
    type: 'number',
    candidates: [
      { header: 'Property / Year Built', priority: 1 },
    ],
  },
  {
    canonicalName: 'city',
    label: 'City',
    type: 'string',
    candidates: [
      { header: 'Property Address / City', priority: 1 },
      {
        header: 'Property Address / City, State/Prov, Zip/Postal Code (Address 2)',
        priority: 2,
        requiresCompositeParsing: 'address2',
      },
    ],
  },
  {
    canonicalName: 'state',
    label: 'State',
    type: 'string',
    candidates: [
      { header: 'Property Address / State/Prov', priority: 1 },
      {
        header: 'Property Address / City, State/Prov, Zip/Postal Code (Address 2)',
        priority: 2,
        requiresCompositeParsing: 'address2',
      },
    ],
  },
  {
    canonicalName: 'zipCode',
    label: 'Zip Code',
    type: 'string',
    candidates: [
      { header: 'Property Address / Zip/Postal Code', priority: 1 },
      {
        header: 'Property Address / City, State/Prov, Zip/Postal Code (Address 2)',
        priority: 2,
        requiresCompositeParsing: 'address2',
      },
    ],
  },
  {
    canonicalName: 'country',
    label: 'Country',
    type: 'string',
    candidates: [
      { header: 'Property Address / Country', priority: 1 },
    ],
  },
  {
    canonicalName: 'county',
    label: 'County',
    type: 'string',
    candidates: [
      { header: 'Property Address / County', priority: 1 },
    ],
  },
  {
    canonicalName: 'streetName',
    label: 'Street Name',
    type: 'string',
    candidates: [
      { header: 'Property Address / Street Name', priority: 1 },
      {
        header: 'Property Address / Street Number, Street Name, Unit Number (Address 1)',
        priority: 2,
        requiresCompositeParsing: 'address1',
      },
      // "Street Address" appears in non-Dotloop MLS exports as a composite field
      // containing the full street (e.g. "14 Crestview Dr" or "220 Harbor Pl #6").
      {
        header: 'Street Address',
        priority: 2,
        requiresCompositeParsing: 'address1',
      },
    ],
  },
  {
    canonicalName: 'streetNumber',
    label: 'Street Number',
    type: 'string',
    candidates: [
      { header: 'Property Address / Street Number', priority: 1 },
      {
        header: 'Property Address / Street Number, Street Name, Unit Number (Address 1)',
        priority: 2,
        requiresCompositeParsing: 'address1',
      },
      { header: 'Street Address', priority: 2, requiresCompositeParsing: 'address1' },
    ],
  },
  {
    canonicalName: 'unitNumber',
    label: 'Unit Number',
    type: 'string',
    candidates: [
      { header: 'Property Address / Unit Number', priority: 1 },
      {
        header: 'Property Address / Street Number, Street Name, Unit Number (Address 1)',
        priority: 2,
        requiresCompositeParsing: 'address1',
      },
      { header: 'Street Address', priority: 2, requiresCompositeParsing: 'address1' },
    ],
  },
  {
    canonicalName: 'mlsNumber',
    label: 'MLS Number',
    type: 'string',
    candidates: [
      { header: 'Property Address / MLS Number', priority: 1 },
    ],
  },
  {
    canonicalName: 'parcelTaxId',
    label: 'Parcel/Tax ID',
    type: 'string',
    candidates: [
      { header: 'Property Address / Parcel/Tax ID', priority: 1 },
    ],
  },
  {
    canonicalName: 'managingBroker',
    label: 'Managing Broker',
    type: 'string',
    candidates: [
      { header: 'Company Information / office managing broker', priority: 1 },
    ],
  },
  {
    canonicalName: 'companyDollar',
    label: 'Company Dollar (Net to Office)',
    type: 'number',
    candidates: [
      { header: 'Net to Office', priority: 1 },
    ],
  },
  // Additional fields present in DotloopRecord but needing field-map entries -------
  {
    canonicalName: 'subdivision',
    label: 'Subdivision',
    type: 'string',
    candidates: [
      { header: 'Geographic Description / Subdivision', priority: 1 },
    ],
  },
  {
    canonicalName: 'buyerName',
    label: 'Buyer Name',
    type: 'string',
    candidates: [
      { header: 'Parties / Buyer Name', priority: 1 },
      { header: 'Buyer Name', priority: 2 },
    ],
  },
  {
    canonicalName: 'buyerEmail',
    label: 'Buyer Email',
    type: 'string',
    candidates: [
      { header: 'Parties / Buyer Email', priority: 1 },
      { header: 'Buyer Email', priority: 2 },
    ],
  },
  {
    canonicalName: 'buyerPhone',
    label: 'Buyer Phone',
    type: 'string',
    candidates: [
      { header: 'Parties / Buyer Phone', priority: 1 },
      { header: 'Buyer Phone', priority: 2 },
    ],
  },
  {
    canonicalName: 'sellerName',
    label: 'Seller Name',
    type: 'string',
    candidates: [
      { header: 'Parties / Seller Name', priority: 1 },
      { header: 'Seller Name', priority: 2 },
    ],
  },
  {
    canonicalName: 'sellerEmail',
    label: 'Seller Email',
    type: 'string',
    candidates: [
      { header: 'Parties / Seller Email', priority: 1 },
      { header: 'Seller Email', priority: 2 },
    ],
  },
  {
    canonicalName: 'sellerPhone',
    label: 'Seller Phone',
    type: 'string',
    candidates: [
      { header: 'Parties / Seller Phone', priority: 1 },
      { header: 'Seller Phone', priority: 2 },
    ],
  },
  // Part 1 additions --------------------------------------------------------
  {
    canonicalName: 'listingPrice',
    label: 'Listing Price',
    type: 'number',
    candidates: [
      // "List Price" is the standard MLS column name; Dotloop uses "Current Price"
      // (already mapped separately). These are kept distinct: List Price is the
      // original asking price; Current Price reflects price reductions.
      { header: 'List Price', priority: 1 },
    ],
  },
  {
    canonicalName: 'updatedDate',
    label: 'Last Modified Date',
    type: 'date',
    candidates: [
      { header: 'Last Modified Date', priority: 1 },
    ],
  },
];

// ---------------------------------------------------------------------------
// Composite address parsing
// ---------------------------------------------------------------------------

/**
 * Parse a composite Dotloop address field into its constituent parts.
 *
 * address1 format: "697 Beacon St" or "36 Neponset Ave, 1"
 *   → { streetNumber, streetName, unitNumber }
 *   Leading digits (optionally followed by a letter, e.g. "36A") = streetNumber.
 *   Remainder before a comma = streetName. After comma = unitNumber.
 *
 * address2 format: "Newton, MA 02122"
 *   → { city, state, zipCode }
 *   Comma-separated: city, state zip.
 *
 * Only invoke when the higher-priority granular header is ABSENT from the
 * parsed CSV's column set. Granular columns always win when present.
 */
export function parseCompositeAddressField(
  value: string,
  type: 'address1' | 'address2',
): Record<string, string> {
  const trimmed = value.trim();

  if (type === 'address2') {
    // "Newton, MA 02122" → city="Newton", state="MA", zipCode="02122"
    // "Hamilton, OH 45013" → city="Hamilton", state="OH", zipCode="45013"
    const parts = trimmed.split(',').map((p) => p.trim());
    const city = parts[0] ?? '';
    const stateZip = (parts[1] ?? '').trim().split(/\s+/);
    const state = stateZip[0] ?? '';
    const zipCode = stateZip[1] ?? '';
    return { city, state, zipCode };
  }

  // address1: "697 Beacon St" or "210 Eaton Ave, 3" or "1100 Nilles Rd, 12"
  // Pattern: leading number(s) + optional letter = streetNumber, rest = streetName,
  // optional comma-separated suffix = unitNumber.
  const match = trimmed.match(/^(\d+[A-Za-z]?)\s+(.+)$/);
  if (!match) {
    return { streetNumber: '', streetName: trimmed, unitNumber: '' };
  }

  const streetNumber = match[1];
  const remainder = match[2];

  const commaIdx = remainder.indexOf(',');
  if (commaIdx === -1) {
    return { streetNumber, streetName: remainder.trim(), unitNumber: '' };
  }

  const streetName = remainder.slice(0, commaIdx).trim();
  const unitNumber = remainder.slice(commaIdx + 1).trim();
  return { streetNumber, streetName, unitNumber };
}

// ---------------------------------------------------------------------------
// Candidate conflict detection
// ---------------------------------------------------------------------------

/**
 * Normalise a raw cell value for conflict comparison.
 * Strips whitespace and lowercases — avoids false positives for trivial
 * formatting differences. Date format differences (ISO vs US slash) are
 * intentionally NOT normalised here: "2025-08-08" vs "08/15/2025" are
 * genuinely different values and should surface as a conflict.
 */
function normalizeValue(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * For a single parsed CSV row, check whether the given canonical field has
 * multiple candidate columns present in that row — and whether they agree.
 *
 * Returns:
 *   hasConflict: true  → candidates disagree; the UI must let the user choose.
 *   hasConflict: false → zero or one candidate present, or all agree; use the
 *                        priority-1 candidate's value (first in `values`).
 *
 * Composite-parsing candidates are compared on their RAW cell value (the full
 * composite string). Downstream resolution of composite fields into sub-fields
 * is a separate step after the user has resolved (or confirmed) conflicts.
 *
 * Only invoke when the available column set for this file is known — pass
 * only the headers that exist in the actual uploaded CSV.
 */
export function detectFieldConflicts(
  record: ParsedRow,
  field: CanonicalField,
): { hasConflict: boolean; values: { header: string; value: string }[] } {
  // Collect all candidates that actually exist as columns in this row's file.
  const present = field.candidates
    .filter((c) => Object.prototype.hasOwnProperty.call(record, c.header))
    .sort((a, b) => a.priority - b.priority);

  if (present.length <= 1) {
    const values = present.map((c) => ({ header: c.header, value: record[c.header] ?? '' }));
    return { hasConflict: false, values };
  }

  const values = present.map((c) => ({ header: c.header, value: record[c.header] ?? '' }));

  // Compare normalised values. If any two candidates differ, it's a conflict.
  const normalised = values.map((v) => normalizeValue(v.value));
  const allAgree = normalised.every((n) => n === normalised[0]);

  return { hasConflict: !allAgree, values };
}

// ---------------------------------------------------------------------------
// Bare-alias derivation (Part 2)
// ---------------------------------------------------------------------------

/**
 * Auto-derive "bare" alias candidates from "Section / Field" header strings.
 *
 * Many Dotloop report-builder exports emit headers without the "Section / "
 * prefix (e.g. "Closing Date" instead of "Contract Dates / Closing Date").
 * This function scans every candidate header that contains " / ", extracts
 * the text after the LAST occurrence of " / ", and registers it as an
 * additional candidate at (max existing priority + 10).
 *
 * Duplicates are skipped: if the bare name already exists verbatim as a
 * candidate header on the same field, no new entry is added.
 *
 * Returns a NEW array — does not mutate the input.
 */
export function deriveBareAliasCandidates(fieldMap: CanonicalField[]): CanonicalField[] {
  return fieldMap.map((fieldDef) => {
    const existingHeaders = new Set(fieldDef.candidates.map((c) => c.header));
    const maxPriority = Math.max(...fieldDef.candidates.map((c) => c.priority));

    const newCandidates: CanonicalFieldCandidate[] = [];

    for (const candidate of fieldDef.candidates) {
      const sepIdx = candidate.header.lastIndexOf(' / ');
      if (sepIdx === -1) continue;

      const bare = candidate.header.slice(sepIdx + 3); // 3 = length of ' / '
      if (!bare || existingHeaders.has(bare)) continue;

      existingHeaders.add(bare); // prevent duplicates if two candidates yield the same bare string
      newCandidates.push({ header: bare, priority: maxPriority + 10 });
    }

    if (newCandidates.length === 0) return fieldDef;

    return {
      ...fieldDef,
      candidates: [...fieldDef.candidates, ...newCandidates],
    };
  });
}

/** DOTLOOP_FIELD_MAP augmented with auto-derived bare-name alias candidates. */
export const FIELD_MAP_WITH_BARE_ALIASES: CanonicalField[] =
  deriveBareAliasCandidates(DOTLOOP_FIELD_MAP);

// ---------------------------------------------------------------------------
// Curated alias table (Part 3)
// ---------------------------------------------------------------------------

/**
 * Hand-curated, case-insensitive-exact synonyms for headers that appear in
 * non-Dotloop MLS exports, third-party systems, or informal naming conventions
 * that cannot be reliably matched by fuzzy token overlap.
 *
 * Matching: header is trimmed + lowercased before comparison.
 *
 * TODO: "Total Commission Rates" is intentionally left unmapped here.
 * It appears in some legacy exports but conflates commission rate and total in
 * a way that is ambiguous. Add it once the semantics are confirmed.
 */
export const CURATED_ALIASES: { header: string; canonicalName: string }[] = [
  // Property details — common abbreviations
  { header: 'Beds',         canonicalName: 'bedrooms' },
  { header: 'Baths',        canonicalName: 'bathrooms' },
  { header: 'Full Baths',   canonicalName: 'bathrooms' },
  { header: 'Sqft',         canonicalName: 'squareFootage' },
  { header: 'Sq Ft',        canonicalName: 'squareFootage' },
  { header: 'Sq. Ft.',      canonicalName: 'squareFootage' },
  { header: 'SF',           canonicalName: 'squareFootage' },
  // MLS identifier
  { header: 'MLS #',        canonicalName: 'mlsNumber' },
  { header: 'MLS#',         canonicalName: 'mlsNumber' },
  { header: 'MLS ID',       canonicalName: 'mlsNumber' },
  // Loop / transaction status
  { header: 'Listing Status',     canonicalName: 'loopStatus' },
  { header: 'Status',             canonicalName: 'loopStatus' },
  { header: 'Transaction Status', canonicalName: 'loopStatus' },
  // Compliance
  { header: 'Review Stage', canonicalName: 'complianceStatus' },
  { header: 'Compliance',   canonicalName: 'complianceStatus' },
  // Commission
  { header: 'Commission %',   canonicalName: 'commissionRate' },
  { header: 'Commission Pct', canonicalName: 'commissionRate' },
];

// ---------------------------------------------------------------------------
// Fuzzy header matching (Part 5)
// ---------------------------------------------------------------------------

export interface FuzzyMatchResult {
  canonicalName: string;
  score: number;
}

/**
 * Tokenize a header string for fuzzy comparison.
 * Lowercases, replaces punctuation (#, %, ., /, -) with spaces,
 * collapses whitespace, then splits into non-empty tokens.
 */
function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[#%./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Decide whether two tokens are equivalent for Jaccard scoring.
 *
 *  Rule 1 — exact: always matches.
 *  Rule 2 — shared-prefix stem: the two tokens share a common prefix of
 *            ≥ 4 characters AND their lengths differ by ≥ 2.
 *            This lets "close"/"closing" and "list"/"listing" match (they
 *            share "clos" / "list" for ≥ 4 chars, diff ≥ 2) while preventing
 *            single-char suffix differences like "agent"/"agents" (diff = 1)
 *            from producing false positives.
 *
 *  Note: "close".startsWith("closing") is false because char-5 is 'e' vs 'i';
 *  the shared-prefix approach handles this correctly by measuring the actual
 *  character run that the two strings have in common.
 */
function sharedPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer  = a.length <= b.length ? b : a;
  return (
    longer.length - shorter.length >= 2 &&
    sharedPrefixLength(a, b) >= 4
  );
}

/**
 * Compute Jaccard-style token-overlap score between two token arrays.
 * Uses greedy one-to-one matching so each token is counted at most once.
 * Score = |intersection| / (|A| + |B| − |intersection|).
 */
function jaccardScore(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 && tokensB.length === 0) return 1;
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const usedB = new Set<number>();
  let intersection = 0;

  for (const ta of tokensA) {
    for (let i = 0; i < tokensB.length; i++) {
      if (!usedB.has(i) && tokensMatch(ta, tokensB[i])) {
        intersection++;
        usedB.add(i);
        break;
      }
    }
  }

  const union = tokensA.length + tokensB.length - intersection;
  return union === 0 ? 0 : intersection / union;
}

const FUZZY_THRESHOLD = 0.34;

/**
 * Fuzzy-match a raw header string against every canonical field's label using
 * Jaccard token overlap (see `jaccardScore` and `tokensMatch` above).
 *
 * Returns the single best-scoring match whose score meets FUZZY_THRESHOLD,
 * or null if no match qualifies. Uses `fieldMap` as the search space so callers
 * can pass DOTLOOP_FIELD_MAP or FIELD_MAP_WITH_BARE_ALIASES.
 */
export function fuzzyMatchHeader(
  header: string,
  fieldMap: CanonicalField[],
): FuzzyMatchResult | null {
  const inputTokens = tokenize(header);
  if (inputTokens.length === 0) return null;

  let bestScore = 0;
  let bestCanonicalName: string | null = null;

  for (const fieldDef of fieldMap) {
    const score = jaccardScore(inputTokens, tokenize(fieldDef.label));
    if (score > bestScore) {
      bestScore = score;
      bestCanonicalName = fieldDef.canonicalName;
    }
  }

  if (bestScore >= FUZZY_THRESHOLD && bestCanonicalName !== null) {
    return { canonicalName: bestCanonicalName, score: bestScore };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Tiered header resolution orchestrator (Part 6)
// ---------------------------------------------------------------------------

export type MatchTier = 'exact' | 'curatedAlias' | 'fuzzy' | 'unmatched';

export interface HeaderResolution {
  /** The raw header string that was resolved */
  header: string;
  /** Canonical field name, or null when tier is 'unmatched' */
  canonicalName: string | null;
  tier: MatchTier;
  /** Only present when tier === 'fuzzy' */
  fuzzyScore?: number;
}

/**
 * Resolve a single CSV header string to a canonical field name using a
 * three-tier fallback strategy:
 *
 *   Tier 1 — exact     : case-insensitive, trimmed match against every candidate
 *                         header in FIELD_MAP_WITH_BARE_ALIASES (includes
 *                         auto-derived bare-name aliases).
 *   Tier 2 — curated   : case-insensitive match against CURATED_ALIASES
 *                         (abbreviations and informal synonyms like "Beds", "Sqft").
 *   Tier 3 — fuzzy     : Jaccard token-overlap against field labels, threshold 0.34.
 *   Tier 4 — unmatched : canonicalName is null.
 *
 * This function is pure and stateless — safe to call from any context.
 * Do NOT wire into FieldMapper / UploadZone / csvParser until a later task.
 */
export function resolveHeader(header: string): HeaderResolution {
  const normalized = header.trim().toLowerCase();

  // --- Tier 1: exact candidate match (includes bare aliases) ---
  for (const fieldDef of FIELD_MAP_WITH_BARE_ALIASES) {
    for (const candidate of fieldDef.candidates) {
      if (candidate.header.trim().toLowerCase() === normalized) {
        return { header, canonicalName: fieldDef.canonicalName, tier: 'exact' };
      }
    }
  }

  // --- Tier 2: curated alias ---
  const curatedMatch = CURATED_ALIASES.find(
    (a) => a.header.trim().toLowerCase() === normalized,
  );
  if (curatedMatch) {
    return { header, canonicalName: curatedMatch.canonicalName, tier: 'curatedAlias' };
  }

  // --- Tier 3: fuzzy label overlap ---
  const fuzzy = fuzzyMatchHeader(header, FIELD_MAP_WITH_BARE_ALIASES);
  if (fuzzy) {
    return {
      header,
      canonicalName: fuzzy.canonicalName,
      tier: 'fuzzy',
      fuzzyScore: fuzzy.score,
    };
  }

  // --- Tier 4: unmatched ---
  return { header, canonicalName: null, tier: 'unmatched' };
}

// ---------------------------------------------------------------------------
// Storage versioning
// ---------------------------------------------------------------------------

/**
 * v2 — added Jun 2026 to track DOTLOOP_FIELD_MAP version. Increment version
 * key when field map changes significantly to prevent stale mappings from
 * silently mis-mapping columns.
 */
export const MAPPING_STORAGE_VERSION = 'v2';
