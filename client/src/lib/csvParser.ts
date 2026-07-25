/**
 * CSV Parser and Data Analysis Utilities for Dotloop Reports
 * Handles parsing, validation, and transformation of Dotloop CSV exports
 */

import {
  resolveHeader,
  parseCompositeAddressField,
  FIELD_MAP_WITH_BARE_ALIASES,
  type CanonicalField,
  type MatchTier,
} from './dotloopFieldMap';

// ---------------------------------------------------------------------------
// Module-level lookup tables (computed once at import time)
// ---------------------------------------------------------------------------

/** Maps normalized raw header strings to their composite parsing type. */
const COMPOSITE_HEADERS_MAP = new Map<string, 'address1' | 'address2'>();
for (const fieldDef of FIELD_MAP_WITH_BARE_ALIASES) {
  for (const candidate of fieldDef.candidates) {
    if (candidate.requiresCompositeParsing) {
      COMPOSITE_HEADERS_MAP.set(candidate.header.trim().toLowerCase(), candidate.requiresCompositeParsing);
    }
  }
}

/** Maps canonical field names to their declared type for value normalization. */
const CANONICAL_TYPE_MAP = new Map<string, CanonicalField['type']>();
for (const fieldDef of FIELD_MAP_WITH_BARE_ALIASES) {
  CANONICAL_TYPE_MAP.set(fieldDef.canonicalName, fieldDef.type);
}

/** All known canonical names — used to separate recognized from pass-through keys. */
const KNOWN_CANONICAL_NAMES = new Set([
  ...FIELD_MAP_WITH_BARE_ALIASES.map((f) => f.canonicalName),
  'loopViewUrl',
]);

// ---------------------------------------------------------------------------
// Value normalization helpers
// ---------------------------------------------------------------------------

function normalizeFieldValue(value: unknown, type: CanonicalField['type']): unknown {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  switch (type) {
    case 'number': {
      const cleaned = str.replace(/[$,\s%]/g, '');
      const n = parseFloat(cleaned);
      return isNaN(n) ? null : n;
    }
    case 'boolean': {
      const lower = str.toLowerCase();
      if (['true', '1', 'yes'].includes(lower)) return true;
      if (['false', '0', 'no'].includes(lower)) return false;
      return null;
    }
    case 'string[]':
      return str.split(',').map((s) => s.trim()).filter(Boolean);
    case 'date':
    case 'string':
    default:
      return str;
  }
}

const getStr = (v: unknown, def = ''): string =>
  v != null && v !== '' ? String(v) : def;

const getNum = (v: unknown, def = 0): number => {
  if (v == null) return def;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s%]/g, ''));
  return isNaN(n) ? def : n;
};

const getOptNum = (v: unknown): number | undefined => {
  if (v == null) return undefined;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s%]/g, ''));
  return isNaN(n) ? undefined : n;
};

// ---------------------------------------------------------------------------
// DotloopRecord interface
// ---------------------------------------------------------------------------

export interface DotloopRecord {
  // Core identifiers
  loopId: string;
  loopViewUrl: string;
  loopName: string;
  loopStatus: string;
  complianceStatus: string;
  tags: string[];
  // Dates
  createdDate: string;
  closingDate: string;
  listingDate: string;
  offerDate: string;
  // Address
  address: string;
  city: string;
  state: string;
  county: string;
  // Financials
  price: number;
  salePrice: number;
  commissionRate: number;
  commissionTotal: number;
  earnestMoney: number;
  buySideCommission: number;
  sellSideCommission: number;
  companyDollar: number;
  originalPrice: number;
  referralPercentage: number;
  // Property
  propertyType: string;
  bedrooms: number;
  bathrooms: number;
  squareFootage: number;
  yearBuilt: number;
  lotSize: number;
  subdivision: string;
  // Parties
  agents: string;
  createdBy: string;
  leadSource: string;
  referralSource: string;
  buyerName?: string;
  buyerEmail?: string;
  buyerPhone?: string;
  sellerName?: string;
  sellerEmail?: string;
  sellerPhone?: string;
  // New optional fields (Part 1)
  loopViewId?: string;
  updatedDate?: string;
  expirationDate?: string;
  contractAgreementDate?: string;
  occupancyDate?: string;
  joinedDate?: string;
  listingPrice?: number;
  currentPrice?: number;
  streetNumber?: string;
  streetName?: string;
  unitNumber?: string;
  zipCode?: string;
  country?: string;
  mlsNumber?: string;
  parcelTaxId?: string;
  earnestMoneyHeldBy?: string;
  hoaDues?: number;
  remarks?: string;
  propertyExcludes?: string;
  legalDescription?: string;
  managingBroker?: string;
  buySideCommissionPct?: number;
  sellSideCommissionPct?: number;
  createdByAdmin?: boolean;
  [key: string]: any;
}

export interface MetricTrend {
  value: number;
  direction: 'up' | 'down' | 'neutral';
}

export interface DashboardMetrics {
  totalTransactions: number;
  activeListings: number;
  underContract: number;
  closed: number;
  archived: number;
  totalSalesVolume: number;
  averagePrice: number;
  totalCommission: number;
  totalCompanyDollar: number; // Added field
  averageDaysToClose: number;
  closingRate: number;
  hasFinancialData: boolean; // New flag to indicate if financial data is present
  trends?: {
    totalTransactions: MetricTrend;
    totalVolume: MetricTrend;
    avgCommission: MetricTrend;
    avgSalePrice: MetricTrend;
    avgDaysToClose: MetricTrend;
    closingRate: MetricTrend;
  };
}

export interface ChartData {
  label: string;
  value: number;
  percentage?: number;
  movingAverage?: number;
}

export interface AgentMetrics {
  agentName: string;
  totalTransactions: number;
  closedDeals: number;
  closingRate: number;
  totalCommission: number;
  averageCommission: number;
  totalSalesVolume: number;
  averageSalesPrice: number;
  averageDaysToClose: number;
  activeListings: number;
  underContract: number;
  buySideCommission: number;
  sellSideCommission: number;
  buySidePercentage: number;
  sellSidePercentage: number;
  companyDollar: number;
}

/**
 * Progress callback for parsing operations
 */
export type ParseProgressCallback = (progress: number, message?: string) => void;

// Default column headers for headless CSV exports (no header row)
const HEADLESS_CSV_HEADERS = [
  'Agents', 'Address', 'Lead Source', 'Listing Date', 'Price', 'Loop Status',
  'Offer Date', 'Closing Date', 'Review Status', 'Commission Split', 'Transaction Side',
  'Total Commission', 'Commission Rate', 'Buy Side Commission', 'Sell Side Commission',
  'Buy Side %', 'Sell Side %',
];

const HEADER_KEYWORDS = ['Loop Name', 'Price', 'Closing Date', 'Address', 'Lead Source', 'Loop View', 'Loop ID', 'Agents'];

function looksLikeHeader(fields: string[]): boolean {
  return fields.some((f) =>
    HEADER_KEYWORDS.some((h) => f.toLowerCase().includes(h.toLowerCase()))
  );
}

/** Detect headers and data start index from raw CSV lines. */
function detectHeadersAndStart(lines: string[]): { headers: string[]; startIndex: number } {
  if (lines.length === 0) return { headers: HEADLESS_CSV_HEADERS, startIndex: 0 };

  const firstFields = parseCSVLine(lines[0]);

  // If the first line has very few fields (e.g. a title like "Messy Test Export 2025"),
  // check if the second line is the real header row.
  if (firstFields.length <= 3 && lines.length > 1) {
    const secondFields = parseCSVLine(lines[1]);
    if (secondFields.length > 5 && looksLikeHeader(secondFields)) {
      return { headers: secondFields.map((h) => h.trim()), startIndex: 2 };
    }
  }

  if (looksLikeHeader(firstFields)) {
    return { headers: firstFields.map((h) => h.trim()), startIndex: 1 };
  }

  return { headers: HEADLESS_CSV_HEADERS, startIndex: 0 };
}

/**
 * Parse CSV string into records with progress tracking
 */
export function parseCSV(
  csvContent: string,
  onProgress?: ParseProgressCallback
): DotloopRecord[] {
  onProgress?.(0, 'Starting CSV parsing...');
  const lines = csvContent.split('\n').filter((line) => line.trim());
  if (lines.length < 1) {
    onProgress?.(100, 'No data to parse');
    return [];
  }

  onProgress?.(10, `Processing ${lines.length} lines...`);

  const { headers, startIndex } = detectHeadersAndStart(lines);

  const records: DotloopRecord[] = [];
  const totalLines = lines.length - startIndex;

  for (let i = startIndex; i < lines.length; i++) {
    // Update progress every 100 lines
    if (i % 100 === 0) {
      const progress = 10 + Math.round((i - startIndex) / totalLines * 80);
      onProgress?.(progress, `Parsed ${i - startIndex} of ${totalLines} records...`);
    }
    const line = lines[i];
    if (!line.trim()) continue;

    // Skip lines that look like empty commas (e.g. ",,,,,,,,,")
    if (line.replace(/,/g, '').trim().length === 0) continue;

    try {
      const fields = parseCSVLine(line);
      const record: any = {};

      headers.forEach((header, index) => {
        record[header] = fields[index] || '';
      });

      // Map to normalized fields
      const normalized = normalizeRecord(record);
      if (normalized) {
        records.push(normalized);
      }
    } catch (error) {
      console.error('Error parsing line', i, ':', error);
    }
  }
  
  onProgress?.(100, `Parsed ${records.length} records successfully`);

  return records;
}

/**
 * Calculate agent performance metrics
 */
export function calculateAgentMetrics(records: DotloopRecord[]): AgentMetrics[] {
  const agentMap = new Map<string, any>();

  records.forEach(record => {
    // Handle multiple agents (comma-separated)
    const agents = record.agents
      ? record.agents.split(',').map(a => a.trim()).filter(a => a)
      : [];

    const status = (record.loopStatus || '').toLowerCase();
    const isClosed = status === 'closed' || status === 'sold';
    const isActive = status.includes('active');
    const isUC = status === 'under contract';

    agents.forEach(agentName => {
      if (!agentMap.has(agentName)) {
        agentMap.set(agentName, {
          agentName,
          totalTransactions: 0,
          closedDeals: 0,
          totalCommission: 0,
          totalSalesVolume: 0,
          daysToCloseList: [],
          activeListings: 0,
          underContract: 0,
          buySideCommission: 0,
          sellSideCommission: 0,
          companyDollar: 0,
        });
      }

      const agent = agentMap.get(agentName)!;
      agent.totalTransactions++;

      if (isClosed) {
        agent.closedDeals++;
        // Only accumulate financial metrics for closed deals
        agent.totalCommission += record.commissionTotal || 0;
        agent.totalSalesVolume += record.salePrice || record.price || 0;
        agent.buySideCommission += record.buySideCommission || 0;
        agent.sellSideCommission += record.sellSideCommission || 0;
        agent.companyDollar += record.companyDollar || 0;

        // Days to close: prefer listingDate, fall back to createdDate
        const startDateStr = record.listingDate || record.createdDate;
        if (record.closingDate && startDateStr) {
          const start = new Date(startDateStr);
          const closing = new Date(record.closingDate);
          if (!isNaN(start.getTime()) && !isNaN(closing.getTime())) {
            const daysToClose = Math.ceil(
              (closing.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)
            );
            if (daysToClose > 0) {
              agent.daysToCloseList.push(daysToClose);
            }
          }
        }
      } else if (isActive) {
        agent.activeListings++;
      } else if (isUC) {
        agent.underContract++;
      }
    });
  });

  // Convert to array and calculate final metrics
  return Array.from(agentMap.values())
    .map(agent => ({
      agentName: agent.agentName,
      totalTransactions: agent.totalTransactions,
      closedDeals: agent.closedDeals,
      closingRate:
        agent.totalTransactions > 0
          ? (agent.closedDeals / agent.totalTransactions) * 100
          : 0,
      totalCommission: agent.totalCommission,
      averageCommission:
        agent.closedDeals > 0
          ? agent.totalCommission / agent.closedDeals
          : 0,
      totalSalesVolume: agent.totalSalesVolume,
      averageSalesPrice:
        agent.closedDeals > 0
          ? agent.totalSalesVolume / agent.closedDeals
          : 0,
      averageDaysToClose:
        agent.daysToCloseList.length > 0
          ? Math.round(
              agent.daysToCloseList.reduce((a: number, b: number) => a + b, 0) /
                agent.daysToCloseList.length
            )
          : 0,
      activeListings: agent.activeListings,
      underContract: agent.underContract,
      buySideCommission: agent.buySideCommission,
      sellSideCommission: agent.sellSideCommission,
      buySidePercentage:
        agent.totalCommission > 0
          ? (agent.buySideCommission / agent.totalCommission) * 100
          : 0,
      sellSidePercentage:
        agent.totalCommission > 0
          ? (agent.sellSideCommission / agent.totalCommission) * 100
          : 0,
      companyDollar: agent.companyDollar,
    }))
    .sort((a: AgentMetrics, b: AgentMetrics) => b.totalCommission - a.totalCommission);
}

/**
 * Parse a single CSV line handling quoted fields
 */
function parseCSVLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  fields.push(current);
  return fields;
}

/**
 * Normalize a raw CSV row (header→value object) into a typed DotloopRecord.
 *
 * Resolution order for each raw key:
 *   1. Explicit mapping override (mapping param): { canonicalName → csvHeader }
 *   2. resolveHeader() — tier: exact > curatedAlias > fuzzy > unmatched
 *   3. Composite address fields (address1/address2) are parsed to sub-fields
 *   4. Unmatched keys pass through via the [key: string]: any index signature
 */
export function normalizeRecord(raw: any, mapping?: Record<string, string>): DotloopRecord | null {
  try {
    const out: Record<string, unknown> = {};
    const compositeParsed = new Set<string>();

    const applyValue = (canonicalName: string, rawValue: unknown) => {
      const type = CANONICAL_TYPE_MAP.get(canonicalName) ?? 'string';
      out[canonicalName] = normalizeFieldValue(rawValue, type);
    };

    // Step 1: Apply explicit mapping override (canonicalName → csvHeader)
    if (mapping) {
      for (const [canonicalName, csvHeader] of Object.entries(mapping)) {
        if (csvHeader && raw[csvHeader] !== undefined) {
          applyValue(canonicalName, raw[csvHeader]);
        }
      }
    }

    // Step 2: Resolve each raw key via the tiered header resolver
    for (const rawKey of Object.keys(raw)) {
      const rawValue = raw[rawKey];
      const normalizedKey = rawKey.trim().toLowerCase();

      // Composite address headers parse to multiple sub-fields
      const compositeType = COMPOSITE_HEADERS_MAP.get(normalizedKey);
      if (compositeType && !compositeParsed.has(normalizedKey)) {
        compositeParsed.add(normalizedKey);
        const parsed = parseCompositeAddressField(String(rawValue ?? ''), compositeType);
        for (const [k, v] of Object.entries(parsed)) {
          if (out[k] === undefined) out[k] = v;
        }
        continue;
      }

      const resolution = resolveHeader(rawKey);

      if (resolution.tier === 'unmatched') {
        // Preserve unknown columns — downstream code can read them via index signature
        if (out[rawKey] === undefined) out[rawKey] = rawValue;
        continue;
      }

      const canonicalName = resolution.canonicalName!;
      if (out[canonicalName] !== undefined) continue; // mapping override takes priority
      applyValue(canonicalName, rawValue);
    }

    // Step 3: Build typed DotloopRecord with fallbacks for required fields
    const loopId = getStr(out.loopId);
    const loopName = getStr(out.loopName) || getStr(out.address);
    const address = getStr(out.address) || loopName;
    const loopViewUrl = loopId ? `https://www.dotloop.com/loop/${loopId}/view` : '';

    // Unknown pass-through columns (not in the canonical set)
    const passThrough = Object.fromEntries(
      Object.entries(out).filter(([k]) => !KNOWN_CANONICAL_NAMES.has(k))
    );

    return {
      // Core identifiers
      loopId,
      loopViewUrl,
      loopName,
      loopStatus: getStr(out.loopStatus),
      complianceStatus: getStr(out.complianceStatus, 'No Status'),
      tags: Array.isArray(out.tags) ? (out.tags as string[]) : [],
      // Dates
      createdDate: getStr(out.createdDate),
      closingDate: getStr(out.closingDate),
      listingDate: getStr(out.listingDate),
      offerDate: getStr(out.offerDate),
      // Address
      address,
      city: getStr(out.city),
      state: getStr(out.state),
      county: getStr(out.county),
      // Financials
      price: getNum(out.price),
      salePrice: getNum(out.salePrice) || getNum(out.price),
      commissionRate: getNum(out.commissionRate),
      commissionTotal: getNum(out.commissionTotal),
      earnestMoney: getNum(out.earnestMoney),
      buySideCommission: getNum(out.buySideCommission),
      sellSideCommission: getNum(out.sellSideCommission),
      companyDollar: getNum(out.companyDollar),
      originalPrice: getNum(out.originalPrice),
      referralPercentage: getNum(out.referralPercentage),
      // Property
      propertyType: getStr(out.propertyType, 'Residential'),
      bedrooms: Math.round(getNum(out.bedrooms)),
      bathrooms: getNum(out.bathrooms),
      squareFootage: Math.round(getNum(out.squareFootage)),
      yearBuilt: Math.round(getNum(out.yearBuilt)),
      lotSize: getNum(out.lotSize),
      subdivision: getStr(out.subdivision),
      // Parties
      agents: getStr(out.agents),
      createdBy: getStr(out.createdBy) || getStr(out.agents),
      leadSource: getStr(out.leadSource),
      referralSource: getStr(out.referralSource),
      buyerName: getStr(out.buyerName) || undefined,
      buyerEmail: getStr(out.buyerEmail) || undefined,
      buyerPhone: getStr(out.buyerPhone) || undefined,
      sellerName: getStr(out.sellerName) || undefined,
      sellerEmail: getStr(out.sellerEmail) || undefined,
      sellerPhone: getStr(out.sellerPhone) || undefined,
      // New optional fields (Part 1)
      loopViewId: getStr(out.loopViewId) || undefined,
      updatedDate: getStr(out.updatedDate) || undefined,
      expirationDate: getStr(out.expirationDate) || undefined,
      contractAgreementDate: getStr(out.contractAgreementDate) || undefined,
      occupancyDate: getStr(out.occupancyDate) || undefined,
      joinedDate: getStr(out.joinedDate) || undefined,
      listingPrice: getOptNum(out.listingPrice),
      currentPrice: getOptNum(out.currentPrice),
      streetNumber: getStr(out.streetNumber) || undefined,
      streetName: getStr(out.streetName) || undefined,
      unitNumber: getStr(out.unitNumber) || undefined,
      zipCode: getStr(out.zipCode) || undefined,
      country: getStr(out.country) || undefined,
      mlsNumber: getStr(out.mlsNumber) || undefined,
      parcelTaxId: getStr(out.parcelTaxId) || undefined,
      earnestMoneyHeldBy: getStr(out.earnestMoneyHeldBy) || undefined,
      hoaDues: getOptNum(out.hoaDues),
      remarks: getStr(out.remarks) || undefined,
      propertyExcludes: getStr(out.propertyExcludes) || undefined,
      legalDescription: getStr(out.legalDescription) || undefined,
      managingBroker: getStr(out.managingBroker) || undefined,
      buySideCommissionPct: getOptNum(out.buySideCommissionPct),
      sellSideCommissionPct: getOptNum(out.sellSideCommissionPct),
      createdByAdmin: typeof out.createdByAdmin === 'boolean' ? out.createdByAdmin : undefined,
      // Pass through unrecognized columns
      ...passThrough,
    };
  } catch (error) {
    console.error('Error normalizing record:', error);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Raw CSV extraction (used by header analysis in upload pipeline)
// ---------------------------------------------------------------------------

/**
 * Parse a CSV string into raw rows (header→value string maps) without
 * normalizing values. Used to extract headers for analysis before deciding
 * whether to show FieldMapper.
 */
export function parseCSVRaw(csvContent: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const lines = csvContent.split('\n').filter((line) => line.trim());
  if (lines.length < 1) return { headers: [], rows: [] };

  const { headers, startIndex } = detectHeadersAndStart(lines);
  const rows: Record<string, string>[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.replace(/,/g, '').trim().length === 0) continue;
    const fields = parseCSVLine(line);
    const row: Record<string, string> = {};
    headers.forEach((header, idx) => {
      row[header] = fields[idx] ?? '';
    });
    rows.push(row);
  }

  return { headers, rows };
}

// ---------------------------------------------------------------------------
// Header analysis (used by upload pipeline for FieldMapper activation)
// ---------------------------------------------------------------------------

export interface HeaderAnalysis {
  unmatched: string[];   // tier === 'unmatched'
  fuzzy: string[];       // tier === 'fuzzy'
  autoMapped: string[];  // tier === 'exact' | 'curatedAlias'
}

/**
 * Classify each CSV header into one of three tiers using resolveHeader().
 * The upload pipeline uses this to decide whether to block on FieldMapper
 * (any unmatched headers) or show it as a non-blocking review panel (fuzzy only).
 */
export function analyzeHeaders(rawHeaders: string[]): HeaderAnalysis {
  const unmatched: string[] = [];
  const fuzzy: string[] = [];
  const autoMapped: string[] = [];

  for (const header of rawHeaders) {
    const resolution = resolveHeader(header);
    switch (resolution.tier as MatchTier) {
      case 'exact':
      case 'curatedAlias':
        autoMapped.push(header);
        break;
      case 'fuzzy':
        fuzzy.push(header);
        break;
      case 'unmatched':
        unmatched.push(header);
        break;
    }
  }

  return { unmatched, fuzzy, autoMapped };
}

/**
 * Calculate dashboard metrics from records
 */
import { calculateTrend } from './dateUtils';

export function calculateMetrics(records: DotloopRecord[], previousRecords?: DotloopRecord[]): DashboardMetrics {
  const calculateBaseMetrics = (recs: DotloopRecord[]) => {
    if (recs.length === 0) {
      return {
        totalTransactions: 0,
        activeListings: 0,
        underContract: 0,
        closed: 0,
        archived: 0,
        totalSalesVolume: 0,
        averagePrice: 0,
        totalCommission: 0,
        totalCompanyDollar: 0,
        averageDaysToClose: 0,
        closingRate: 0,
        hasFinancialData: false,
      };
    }

    const statusCounts = {
      activeListings: 0,
      underContract: 0,
      closed: 0,
      archived: 0,
    };

    let totalSalesVolume = 0;
    let totalCommission = 0;
    let totalCompanyDollar = 0;
    let daysToCloseValues: number[] = [];

    recs.forEach(record => {
      const status = record.loopStatus?.toLowerCase() || '';

      if (status.includes('active')) statusCounts.activeListings++;
      else if (status.includes('contract')) statusCounts.underContract++;
      else if (status.includes('closed') || status.includes('sold')) statusCounts.closed++;
      else if (status.includes('archived')) statusCounts.archived++;

      // Only count volume for closed/sold deals
      if (status.includes('closed') || status.includes('sold')) {
        totalSalesVolume += record.salePrice || record.price || 0;
      }
      totalCommission += record.commissionTotal || 0;
      totalCompanyDollar += record.companyDollar || 0;

      // Only calculate days to close for closed/sold deals; prefer listingDate over createdDate
      if (status.includes('closed') || status.includes('sold')) {
        const startDateStr = record.listingDate || record.createdDate;
        if (record.closingDate && startDateStr) {
          const start = new Date(startDateStr);
          const closing = new Date(record.closingDate);
          if (!isNaN(start.getTime()) && !isNaN(closing.getTime())) {
            const days = Math.ceil((closing.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
            if (days > 0) daysToCloseValues.push(days);
          }
        }
      }
    });

    const totalTransactions = recs.length;
    const averagePrice = statusCounts.closed > 0 ? totalSalesVolume / statusCounts.closed : 0;
    const averageDaysToClose = daysToCloseValues.length > 0 
      ? Math.round(daysToCloseValues.reduce((a, b) => a + b, 0) / daysToCloseValues.length) 
      : 0;
    const closingRate = totalTransactions > 0 ? (statusCounts.closed / totalTransactions) * 100 : 0;
    
    // Check if any record has commission data > 0
    const hasFinancialData = recs.some(r => (r.commissionTotal || 0) > 0 || (r.companyDollar || 0) > 0);

    return {
      totalTransactions,
      activeListings: statusCounts.activeListings,
      underContract: statusCounts.underContract,
      closed: statusCounts.closed,
      archived: statusCounts.archived,
      totalSalesVolume,
      averagePrice,
      totalCommission,
      totalCompanyDollar,
      averageDaysToClose,
      closingRate,
      hasFinancialData,
    };
  };

  const currentMetrics = calculateBaseMetrics(records);
  
  // Calculate trends if previous records exist
  let trends;
  if (previousRecords && previousRecords.length > 0) {
    const prevMetrics = calculateBaseMetrics(previousRecords);
    
    trends = {
      totalTransactions: calculateTrend(currentMetrics.totalTransactions, prevMetrics.totalTransactions),
      totalVolume: calculateTrend(currentMetrics.totalSalesVolume, prevMetrics.totalSalesVolume),
      avgCommission: calculateTrend(currentMetrics.totalCommission / (currentMetrics.closed || 1), prevMetrics.totalCommission / (prevMetrics.closed || 1)),
      avgSalePrice: calculateTrend(currentMetrics.averagePrice, prevMetrics.averagePrice),
      avgDaysToClose: calculateTrend(currentMetrics.averageDaysToClose, prevMetrics.averageDaysToClose),
      closingRate: calculateTrend(currentMetrics.closingRate, prevMetrics.closingRate),
    };
  }

  return {
    ...currentMetrics,
    trends,
  };
}

// Helper functions for getting chart data
export function getPipelineData(records: DotloopRecord[]): ChartData[] {
  const counts: Record<string, number> = {};
  
  records.forEach(r => {
    const status = r.loopStatus || 'Unknown';
    counts[status] = (counts[status] || 0) + 1;
  });

  return Object.entries(counts)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

export function getLeadSourceData(records: DotloopRecord[]): ChartData[] {
  const counts: Record<string, number> = {};
  
  records.forEach(r => {
    const source = r.leadSource || 'Unknown';
    counts[source] = (counts[source] || 0) + 1;
  });

  return Object.entries(counts)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10); // Top 10 sources
}

export function getPropertyTypeData(records: DotloopRecord[]): ChartData[] {
  const counts: Record<string, number> = {};
  
  records.forEach(r => {
    const type = r.propertyType || 'Unknown';
    counts[type] = (counts[type] || 0) + 1;
  });

  return Object.entries(counts)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

export function getGeographicData(records: DotloopRecord[]): ChartData[] {
  const counts: Record<string, number> = {};
  
  records.forEach(r => {
    const state = r.state || 'Unknown';
    counts[state] = (counts[state] || 0) + 1;
  });

  return Object.entries(counts)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);
}

export function getSalesOverTime(records: DotloopRecord[]): ChartData[] {
  const monthlyVolume: Record<string, number> = {};
  
  records.forEach(r => {
    // Include ALL deals (Active, Contract, Closed) grouped by listing date
    // This shows pipeline activity, not just closed deals
    const dateToUse = r.listingDate || r.closingDate;
    if (dateToUse) {
      const date = new Date(dateToUse);
      if (!isNaN(date.getTime())) {
        const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
        // Sum total deal value (sale price or listing price)
        monthlyVolume[key] = (monthlyVolume[key] || 0) + (r.salePrice || r.price || 0);
      }
    }
  });

  const sorted = Object.entries(monthlyVolume)
    .map(([label, value]) => ({ label, value, movingAverage: 0 }))
    .sort((a, b) => a.label.localeCompare(b.label));

  // Calculate 3-month moving average
  sorted.forEach((item, idx) => {
    const start = Math.max(0, idx - 2);
    const end = idx + 1;
    const window = sorted.slice(start, end);
    const avg = window.reduce((sum, d) => sum + d.value, 0) / window.length;
    item.movingAverage = avg;
  });

  return sorted;
}
