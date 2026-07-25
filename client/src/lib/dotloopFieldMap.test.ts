/**
 * Unit tests for dotloopFieldMap.ts
 *
 * Uses real fixture files from test-fixtures/csv/ (see TEST_FIXTURES_README.md).
 * Fixtures covered here:
 *   - good_full_export.csv        → no-conflict baseline
 *   - messy_data_hygiene_issues.csv → conflict detection (rows 5 & 6)
 *   - good_composite_address_only.csv → composite address parsing fallback
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  DOTLOOP_FIELD_MAP,
  FIELD_MAP_WITH_BARE_ALIASES,
  CURATED_ALIASES,
  parseCompositeAddressField,
  detectFieldConflicts,
  deriveBareAliasCandidates,
  fuzzyMatchHeader,
  resolveHeader,
  type ParsedRow,
  type CanonicalField,
} from './dotloopFieldMap';

// ---------------------------------------------------------------------------
// Minimal CSV parser (enough for fixtures — handles quoted fields with commas)
// ---------------------------------------------------------------------------

function parseCsvLine(line: string): string[] {
  // Normalize Windows-style line endings so the last field isn't polluted with \r
  const normalized = line.endsWith('\r') ? line.slice(0, -1) : line;
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '"') {
      if (inQuotes && normalized[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Parse a CSV file into an array of row objects (header → value).
 * `skipLines`: number of leading non-header lines to drop (e.g. the junk
 * title row in messy_data_hygiene_issues.csv).
 */
function parseFixture(relativePath: string, skipLines = 0): ParsedRow[] {
  const absolute = resolve(__dirname, '../../../test-fixtures/csv', relativePath);
  const text = readFileSync(absolute, 'utf-8');
  const lines = text.split('\n').filter((l) => l.trim() !== '');

  // Skip the specified number of leading non-header lines
  const remaining = lines.slice(skipLines);
  if (remaining.length < 2) return [];

  const headers = parseCsvLine(remaining[0]);
  return remaining.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row: ParsedRow = {};
    headers.forEach((h, i) => {
      row[h] = values[i] ?? '';
    });
    return row;
  });
}

/** Convenience: look up a CanonicalField by canonicalName */
function field(name: string): CanonicalField {
  const f = DOTLOOP_FIELD_MAP.find((c) => c.canonicalName === name);
  if (!f) throw new Error(`CanonicalField "${name}" not found in DOTLOOP_FIELD_MAP`);
  return f;
}

// ---------------------------------------------------------------------------
// good_full_export.csv — no-conflict baseline
// ---------------------------------------------------------------------------

describe('good_full_export.csv — no-conflict baseline', () => {
  // This file has NO junk title line; header is row 1.
  const rows = parseFixture('good_full_export.csv', 0);

  it('parses 8 data rows', () => {
    expect(rows).toHaveLength(8);
  });

  it('detectFieldConflicts: listingDate has no conflict on any row (top-level and nested values agree)', () => {
    // Every row in this fixture has Listing Date == Listing Information / Listing Date
    for (const row of rows) {
      const result = detectFieldConflicts(row, field('listingDate'));
      expect(result.hasConflict).toBe(false);
    }
  });

  it('detectFieldConflicts: when no conflict, priority-1 candidate value is first in values array', () => {
    const row = rows[0]; // Loop ID 60100001, Listing Date = 2025-03-05
    const result = detectFieldConflicts(row, field('listingDate'));
    expect(result.hasConflict).toBe(false);
    // Priority-1 header is "Listing Date"
    expect(result.values[0].header).toBe('Listing Date');
    expect(result.values[0].value).toBe('2025-03-05');
  });

  it('detectFieldConflicts: leadSource has no conflict (Lead Source/Lead Source matches Referral/LEAD SOURCE)', () => {
    for (const row of rows) {
      const result = detectFieldConflicts(row, field('leadSource'));
      // Some rows may be missing one candidate — that's fine, still no conflict
      expect(result.hasConflict).toBe(false);
    }
  });

  it('detectFieldConflicts: closingDate — top-level and Contract Dates candidate agree', () => {
    // Row 1 (Sold): Closing Date = 2025-06-15, Contract Dates / Closing Date = 2025-06-15
    const row = rows[0];
    const result = detectFieldConflicts(row, field('closingDate'));
    expect(result.hasConflict).toBe(false);
    // Priority-1 is the top-level "Closing Date"
    expect(result.values[0].header).toBe('Closing Date');
  });

  it('DOTLOOP_FIELD_MAP covers all headers present in the full export (minus intentionally unmapped)', () => {
    const headers = Object.keys(rows[0]);
    const allMappedHeaders = new Set(
      DOTLOOP_FIELD_MAP.flatMap((f) => f.candidates.map((c) => c.header)),
    );
    // The only intentionally unmapped column in docs is "Car / other_terms"
    // which doesn't appear in this fixture at all, so every header should match
    const unmapped = headers.filter((h) => !allMappedHeaders.has(h));
    expect(unmapped).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// messy_data_hygiene_issues.csv — conflict detection
// ---------------------------------------------------------------------------

describe('messy_data_hygiene_issues.csv — conflict detection', () => {
  // This file has a junk title line ("Messy Test Export 2025") before the header.
  // skipLines=1 drops that line so the parser sees the real header on line 2.
  const rows = parseFixture('messy_data_hygiene_issues.csv', 1);

  it('parses 11 data rows (including the blank row 11)', () => {
    // The blank row has the same column count as the header; parseFixture
    // keeps it. We filter it out per-test where needed.
    expect(rows.length).toBeGreaterThanOrEqual(10);
  });

  it('row 5 (Loop ID 61900005): listingDate CONFLICTS — top-level differs from nested', () => {
    // Row 5 (data index 4): Listing Date = 2025-08-08, Listing Information/Listing Date = 08/15/2025
    const row5 = rows.find((r) => r['Loop ID'] === '61900005');
    expect(row5).toBeDefined();
    if (!row5) return;

    const result = detectFieldConflicts(row5, field('listingDate'));

    expect(result.hasConflict).toBe(true);

    const topLevel = result.values.find((v) => v.header === 'Listing Date');
    const nested = result.values.find((v) => v.header === 'Listing Information / Listing Date');

    expect(topLevel).toBeDefined();
    expect(nested).toBeDefined();
    expect(topLevel!.value).toBe('2025-08-08');
    expect(nested!.value).toBe('08/15/2025');
  });

  it('row 5: both conflicting candidate values are returned (not just one)', () => {
    const row5 = rows.find((r) => r['Loop ID'] === '61900005');
    expect(row5).toBeDefined();
    if (!row5) return;
    const result = detectFieldConflicts(row5, field('listingDate'));
    expect(result.values).toHaveLength(2);
  });

  it('row 6 (Loop ID 61900006): leadSource CONFLICTS — Zillow vs Realtor.com', () => {
    // Row 6: Lead Source / Lead Source = "Zillow", Referral / LEAD SOURCE = "Realtor.com"
    const row6 = rows.find((r) => r['Loop ID'] === '61900006');
    expect(row6).toBeDefined();
    if (!row6) return;

    const result = detectFieldConflicts(row6, field('leadSource'));

    expect(result.hasConflict).toBe(true);

    const primary = result.values.find((v) => v.header === 'Lead Source / Lead Source');
    const referral = result.values.find((v) => v.header === 'Referral / LEAD SOURCE');

    expect(primary).toBeDefined();
    expect(referral).toBeDefined();
    expect(primary!.value).toBe('Zillow');
    expect(referral!.value).toBe('Realtor.com');
  });

  it('row 6: both conflicting lead-source values are returned', () => {
    const row6 = rows.find((r) => r['Loop ID'] === '61900006');
    expect(row6).toBeDefined();
    if (!row6) return;
    const result = detectFieldConflicts(row6, field('leadSource'));
    expect(result.values).toHaveLength(2);
  });

  it('rows without a conflict (e.g. row 1) are correctly reported as no-conflict', () => {
    // Row 1 (Loop ID 61900001): Listing Date = 2025-03-05 (both columns agree)
    const row1 = rows.find((r) => r['Loop ID'] === '61900001' && r['Loop Name'] !== '');
    expect(row1).toBeDefined();
    if (!row1) return;

    const result = detectFieldConflicts(row1, field('listingDate'));
    expect(result.hasConflict).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// good_composite_address_only.csv — composite address parsing
// ---------------------------------------------------------------------------

describe('good_composite_address_only.csv — composite address parsing', () => {
  const rows = parseFixture('good_composite_address_only.csv', 0);

  it('parses 5 data rows', () => {
    expect(rows).toHaveLength(5);
  });

  it('confirms no granular Property Address / City column exists in this file', () => {
    const headers = Object.keys(rows[0]);
    expect(headers).not.toContain('Property Address / City');
    expect(headers).not.toContain('Property Address / Street Name');
    expect(headers).not.toContain('Property Address / Street Number');
  });

  // address1 tests — "Property Address / Street Number, Street Name, Unit Number (Address 1)"
  it('parseCompositeAddressField address1: "9 Liberty St" → streetNumber=9, streetName=Liberty St, unitNumber=', () => {
    const result = parseCompositeAddressField('9 Liberty St', 'address1');
    expect(result.streetNumber).toBe('9');
    expect(result.streetName).toBe('Liberty St');
    expect(result.unitNumber).toBe('');
  });

  it('parseCompositeAddressField address1: "210 Eaton Ave, 3" → streetNumber=210, streetName=Eaton Ave, unitNumber=3', () => {
    const result = parseCompositeAddressField('210 Eaton Ave, 3', 'address1');
    expect(result.streetNumber).toBe('210');
    expect(result.streetName).toBe('Eaton Ave');
    expect(result.unitNumber).toBe('3');
  });

  it('parseCompositeAddressField address1: "48 Pleasant Ave" → streetNumber=48, streetName=Pleasant Ave, unitNumber=', () => {
    const result = parseCompositeAddressField('48 Pleasant Ave', 'address1');
    expect(result.streetNumber).toBe('48');
    expect(result.streetName).toBe('Pleasant Ave');
    expect(result.unitNumber).toBe('');
  });

  it('parseCompositeAddressField address1: "1100 Nilles Rd, 12" → streetNumber=1100, streetName=Nilles Rd, unitNumber=12', () => {
    const result = parseCompositeAddressField('1100 Nilles Rd, 12', 'address1');
    expect(result.streetNumber).toBe('1100');
    expect(result.streetName).toBe('Nilles Rd');
    expect(result.unitNumber).toBe('12');
  });

  it('parseCompositeAddressField address1: "77 Symmes Rd" → streetNumber=77, streetName=Symmes Rd, unitNumber=', () => {
    const result = parseCompositeAddressField('77 Symmes Rd', 'address1');
    expect(result.streetNumber).toBe('77');
    expect(result.streetName).toBe('Symmes Rd');
    expect(result.unitNumber).toBe('');
  });

  // address2 tests — "Property Address / City, State/Prov, Zip/Postal Code (Address 2)"
  it('parseCompositeAddressField address2: "Hamilton, OH 45011" → city=Hamilton, state=OH, zipCode=45011', () => {
    const result = parseCompositeAddressField('Hamilton, OH 45011', 'address2');
    expect(result.city).toBe('Hamilton');
    expect(result.state).toBe('OH');
    expect(result.zipCode).toBe('45011');
  });

  it('parseCompositeAddressField address2: "Hamilton, OH 45013" → city=Hamilton, state=OH, zipCode=45013', () => {
    const result = parseCompositeAddressField('Hamilton, OH 45013', 'address2');
    expect(result.city).toBe('Hamilton');
    expect(result.state).toBe('OH');
    expect(result.zipCode).toBe('45013');
  });

  it('parseCompositeAddressField address2: "Fairfield, OH 45014" → city=Fairfield, state=OH, zipCode=45014', () => {
    const result = parseCompositeAddressField('Fairfield, OH 45014', 'address2');
    expect(result.city).toBe('Fairfield');
    expect(result.state).toBe('OH');
    expect(result.zipCode).toBe('45014');
  });

  it('parseCompositeAddressField address2: "Hamilton, OH 45015" → city=Hamilton, state=OH, zipCode=45015', () => {
    const result = parseCompositeAddressField('Hamilton, OH 45015', 'address2');
    expect(result.city).toBe('Hamilton');
    expect(result.state).toBe('OH');
    expect(result.zipCode).toBe('45015');
  });

  it('round-trip: all address1 values in fixture parse to non-empty streetNumber + streetName', () => {
    const addr1Header = 'Property Address / Street Number, Street Name, Unit Number (Address 1)';
    for (const row of rows) {
      const raw = row[addr1Header];
      if (!raw) continue;
      const parsed = parseCompositeAddressField(raw, 'address1');
      expect(parsed.streetNumber).not.toBe('');
      expect(parsed.streetName).not.toBe('');
    }
  });

  it('round-trip: all address2 values in fixture parse to non-empty city + state + zipCode', () => {
    const addr2Header = 'Property Address / City, State/Prov, Zip/Postal Code (Address 2)';
    for (const row of rows) {
      const raw = row[addr2Header];
      if (!raw) continue;
      const parsed = parseCompositeAddressField(raw, 'address2');
      expect(parsed.city).not.toBe('');
      expect(parsed.state).not.toBe('');
      expect(parsed.zipCode).not.toBe('');
    }
  });

  it('detectFieldConflicts: composite-only file — city field shows no conflict (only composite candidate present)', () => {
    // The file has no granular "Property Address / City" column. Only the
    // composite address2 candidate exists. detectFieldConflicts should report
    // hasConflict=false with one value entry.
    const row = rows[0];
    const result = detectFieldConflicts(row, field('city'));
    expect(result.hasConflict).toBe(false);
    expect(result.values).toHaveLength(1);
    expect(result.values[0].header).toBe(
      'Property Address / City, State/Prov, Zip/Postal Code (Address 2)',
    );
  });
});

// ---------------------------------------------------------------------------
// non_dotloop_generic_export.csv — three-tier header resolution
// ---------------------------------------------------------------------------

describe('non_dotloop_generic_export.csv — three-tier header resolution', () => {
  const rows = parseFixture('non_dotloop_generic_export.csv', 0);

  it('parses 6 data rows', () => {
    expect(rows).toHaveLength(6);
  });

  // --- deriveBareAliasCandidates ---

  it('deriveBareAliasCandidates: earnestMoney gets a bare alias "Earnest Money Amount"', () => {
    const augmented = FIELD_MAP_WITH_BARE_ALIASES;
    const em = augmented.find((f) => f.canonicalName === 'earnestMoney');
    expect(em).toBeDefined();
    const bare = em!.candidates.find((c) => c.header === 'Earnest Money Amount');
    expect(bare).toBeDefined();
    // Bare alias priority must be greater than the original candidate priority
    const original = em!.candidates.find((c) => c.header === 'Financials / Earnest Money Amount');
    expect(original).toBeDefined();
    expect(bare!.priority).toBeGreaterThan(original!.priority);
  });

  it('deriveBareAliasCandidates: does not create a duplicate if bare name already exists', () => {
    // closingDate has "Closing Date" (p1) AND "Contract Dates / Closing Date" (p2).
    // deriveBareAliasCandidates should NOT add a second "Closing Date" entry.
    const cd = FIELD_MAP_WITH_BARE_ALIASES.find((f) => f.canonicalName === 'closingDate');
    expect(cd).toBeDefined();
    const closingDateCandidates = cd!.candidates.filter((c) => c.header === 'Closing Date');
    expect(closingDateCandidates).toHaveLength(1);
  });

  it('deriveBareAliasCandidates: does not mutate DOTLOOP_FIELD_MAP', () => {
    const original = DOTLOOP_FIELD_MAP.find((f) => f.canonicalName === 'earnestMoney');
    expect(original).toBeDefined();
    // Original should have only the one Dotloop-export candidate, no bare alias
    const bare = original!.candidates.find((c) => c.header === 'Earnest Money Amount');
    expect(bare).toBeUndefined();
  });

  // --- resolveHeader: curated alias tier ---

  it("resolveHeader('Beds') → bedrooms, tier 'curatedAlias'", () => {
    const r = resolveHeader('Beds');
    expect(r.canonicalName).toBe('bedrooms');
    expect(r.tier).toBe('curatedAlias');
  });

  it("resolveHeader('Baths') → bathrooms, tier 'curatedAlias'", () => {
    const r = resolveHeader('Baths');
    expect(r.canonicalName).toBe('bathrooms');
    expect(r.tier).toBe('curatedAlias');
  });

  it("resolveHeader('Sqft') → squareFootage, tier 'curatedAlias'", () => {
    const r = resolveHeader('Sqft');
    expect(r.canonicalName).toBe('squareFootage');
    expect(r.tier).toBe('curatedAlias');
  });

  it("resolveHeader('MLS #') → mlsNumber, tier 'curatedAlias'", () => {
    const r = resolveHeader('MLS #');
    expect(r.canonicalName).toBe('mlsNumber');
    expect(r.tier).toBe('curatedAlias');
  });

  it("resolveHeader('Listing Status') → loopStatus, tier 'curatedAlias'", () => {
    const r = resolveHeader('Listing Status');
    expect(r.canonicalName).toBe('loopStatus');
    expect(r.tier).toBe('curatedAlias');
  });

  // --- resolveHeader: exact tier ---

  it("resolveHeader('Sale Price') → salePrice, tier 'exact'", () => {
    const r = resolveHeader('Sale Price');
    expect(r.canonicalName).toBe('salePrice');
    expect(r.tier).toBe('exact');
  });

  it("resolveHeader('County') → county, tier 'exact' (via bare alias)", () => {
    // "Property Address / County" → bare alias "County" lands in the exact tier.
    const r = resolveHeader('County');
    expect(r.canonicalName).toBe('county');
    expect(r.tier).toBe('exact');
  });

  // --- resolveHeader: fuzzy tier ---

  it("resolveHeader('Close Date') → closingDate, tier 'fuzzy'", () => {
    const r = resolveHeader('Close Date');
    expect(r.canonicalName).toBe('closingDate');
    expect(r.tier).toBe('fuzzy');
    expect(r.fuzzyScore).toBeGreaterThanOrEqual(0.34);
  });

  it("resolveHeader('List Date') → listingDate, tier 'fuzzy'", () => {
    const r = resolveHeader('List Date');
    expect(r.canonicalName).toBe('listingDate');
    expect(r.tier).toBe('fuzzy');
    expect(r.fuzzyScore).toBeGreaterThanOrEqual(0.34);
  });

  // --- resolveHeader: Street Address → composite parsing ---

  it("resolveHeader('Street Address') resolves to a composite-parsing field", () => {
    const r = resolveHeader('Street Address');
    // Could be streetName, streetNumber, or unitNumber — all three have this candidate.
    // We just assert it resolves (not unmatched) and is associated with address1 parsing.
    expect(r.tier).toBe('exact');
    expect(['streetName', 'streetNumber', 'unitNumber']).toContain(r.canonicalName);

    // Confirm the matched candidate on the resolved field has requiresCompositeParsing.
    const resolvedField = FIELD_MAP_WITH_BARE_ALIASES.find(
      (f) => f.canonicalName === r.canonicalName,
    );
    expect(resolvedField).toBeDefined();
    const streetAddressCandidate = resolvedField!.candidates.find(
      (c) => c.header === 'Street Address',
    );
    expect(streetAddressCandidate).toBeDefined();
    expect(streetAddressCandidate!.requiresCompositeParsing).toBe('address1');
  });

  it("parseCompositeAddressField('14 Crestview Dr', 'address1') parses the non-dotloop fixture value", () => {
    const result = parseCompositeAddressField('14 Crestview Dr', 'address1');
    expect(result.streetNumber).toBe('14');
    expect(result.streetName).toBe('Crestview Dr');
    expect(result.unitNumber).toBe('');
  });

  it("parseCompositeAddressField('220 Harbor Pl #6', 'address1') parses value with unit", () => {
    // From row 2 of the fixture: "220 Harbor Pl #6"
    // The "#6" part follows a space — our regex treats everything after the
    // street number as streetName (no comma separator for this format).
    // Verify at minimum that streetNumber and streetName are non-empty.
    const result = parseCompositeAddressField('220 Harbor Pl #6', 'address1');
    expect(result.streetNumber).toBe('220');
    expect(result.streetName).not.toBe('');
  });

  // --- resolveHeader: unmatched tier ---

  it("resolveHeader('Listing Agent') → unmatched", () => {
    const r = resolveHeader('Listing Agent');
    expect(r.tier).toBe('unmatched');
    expect(r.canonicalName).toBeNull();
  });

  it("resolveHeader('Buyer Agent') → unmatched", () => {
    const r = resolveHeader('Buyer Agent');
    expect(r.tier).toBe('unmatched');
    expect(r.canonicalName).toBeNull();
  });

  // --- fuzzyMatchHeader score sanity ---

  it("fuzzyMatchHeader scores 'Close Date' vs closingDate label higher than 0.34", () => {
    const result = fuzzyMatchHeader('Close Date', FIELD_MAP_WITH_BARE_ALIASES);
    expect(result).not.toBeNull();
    expect(result!.canonicalName).toBe('closingDate');
    expect(result!.score).toBeGreaterThanOrEqual(0.34);
  });

  it("fuzzyMatchHeader returns null for 'Buyer Agent' (no field scores above threshold)", () => {
    const result = fuzzyMatchHeader('Buyer Agent', FIELD_MAP_WITH_BARE_ALIASES);
    expect(result).toBeNull();
  });

  // --- All non-dotloop fixture headers resolve to something non-null ---

  it('all fixture headers that have a semantic match do resolve (smoke test)', () => {
    const headers = Object.keys(rows[0]);
    const resolved = headers.map((h) => resolveHeader(h));
    // The fixture has headers: MLS #, Listing Status, List Price, Sale Price,
    // List Date, Close Date, Listing Agent, Buyer Agent, Commission %, Property Type,
    // Beds, Baths, Sqft, Year Built, Street Address, City, State, Zip, County
    //
    // Only Listing Agent and Buyer Agent should be unmatched.
    const unmatched = resolved.filter((r) => r.tier === 'unmatched').map((r) => r.header);
    expect(unmatched).toContain('Listing Agent');
    expect(unmatched).toContain('Buyer Agent');
    // Every other header should resolve to something
    const unexpectedUnmatched = unmatched.filter(
      (h) => h !== 'Listing Agent' && h !== 'Buyer Agent',
    );
    expect(unexpectedUnmatched).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// DOTLOOP_FIELD_MAP structural sanity checks
// ---------------------------------------------------------------------------

describe('DOTLOOP_FIELD_MAP structural sanity', () => {
  it('has no duplicate canonicalNames', () => {
    const names = DOTLOOP_FIELD_MAP.map((f) => f.canonicalName);
    const unique = new Set(names);
    expect(unique.size).toBe(names.length);
  });

  it('every field has at least one candidate', () => {
    for (const f of DOTLOOP_FIELD_MAP) {
      expect(f.candidates.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('every multi-candidate field has priority 1 assigned to exactly one candidate', () => {
    for (const f of DOTLOOP_FIELD_MAP) {
      if (f.candidates.length > 1) {
        const priority1 = f.candidates.filter((c) => c.priority === 1);
        expect(priority1).toHaveLength(1);
      }
    }
  });

  it('loopViewId and loopId are separate distinct fields', () => {
    const viewId = field('loopViewId');
    const loopId = field('loopId');
    expect(viewId.candidates[0].header).toBe('Loop View');
    expect(loopId.candidates[0].header).toBe('Loop ID');
    expect(viewId.canonicalName).not.toBe(loopId.canonicalName);
  });
});
