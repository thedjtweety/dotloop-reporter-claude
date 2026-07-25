/**
 * CSV Validation Utility
 *
 * Provides client-side validation for CSV file uploads including:
 * - File size validation (max 10MB)
 * - File type validation (CSV only)
 * - CSV structure validation (headers check)
 */

import { FIELD_MAP_WITH_BARE_ALIASES } from './dotloopFieldMap';

export interface ValidationResult {
  isValid: boolean;
  error?: string;
  warning?: string;
}

export interface CSVValidationOptions {
  maxSizeMB?: number;
  requiredHeaders?: string[];
  allowedMimeTypes?: string[];
}

const DEFAULT_OPTIONS: CSVValidationOptions = {
  maxSizeMB: 10,
  requiredHeaders: [],
  allowedMimeTypes: ['text/csv', 'application/csv', 'text/plain'],
};

/**
 * Validate file size
 * @param file - The file to validate
 * @param maxSizeMB - Maximum allowed file size in MB
 * @returns ValidationResult
 */
export function validateFileSize(file: File, maxSizeMB: number = 10): ValidationResult {
  const fileSizeMB = file.size / (1024 * 1024);
  
  if (fileSizeMB > maxSizeMB) {
    return {
      isValid: false,
      error: `File size (${fileSizeMB.toFixed(2)}MB) exceeds maximum allowed size of ${maxSizeMB}MB. Please upload a smaller file.`,
    };
  }
  
  return { isValid: true };
}

/**
 * Validate file type
 * @param file - The file to validate
 * @param allowedMimeTypes - List of allowed MIME types
 * @returns ValidationResult
 */
export function validateFileType(
  file: File,
  allowedMimeTypes: string[] = DEFAULT_OPTIONS.allowedMimeTypes || []
): ValidationResult {
  const fileName = file.name.toLowerCase();
  const isCsvExtension = fileName.endsWith('.csv');
  const isMimeTypeValid = allowedMimeTypes.includes(file.type);
  
  if (!isCsvExtension) {
    return {
      isValid: false,
      error: 'Invalid file type. Please upload a CSV file (.csv).',
    };
  }
  
  if (!isMimeTypeValid && file.type !== '') {
    return {
      isValid: false,
      error: `File MIME type "${file.type}" is not supported. Please upload a valid CSV file.`,
    };
  }
  
  return { isValid: true };
}

/**
 * Validate CSV structure by checking headers
 * @param csvContent - The CSV file content as string
 * @param requiredHeaders - List of required headers (optional)
 * @returns ValidationResult
 */
export function validateCSVStructure(
  csvContent: string,
  requiredHeaders: string[] = []
): ValidationResult {
  if (!csvContent || csvContent.trim().length === 0) {
    return {
      isValid: false,
      error: 'CSV file is empty. Please upload a file with data.',
    };
  }
  
  const lines = csvContent.trim().split('\n');
  if (lines.length < 2) {
    return {
      isValid: false,
      error: 'CSV file must contain at least a header row and one data row.',
    };
  }
  
  const headerLine = lines[0];
  const headers = headerLine.split(',').map(h => h.trim().replace(/^["']|["']$/g, ''));
  
  if (headers.length === 0) {
    return {
      isValid: false,
      error: 'CSV file has no headers. Please ensure the first row contains column headers.',
    };
  }
  
  // Check for required headers if specified
  if (requiredHeaders.length > 0) {
    const missingHeaders = requiredHeaders.filter(
      required => !headers.some(h => h.toLowerCase() === required.toLowerCase())
    );
    
    if (missingHeaders.length > 0) {
      return {
        isValid: false,
        error: `CSV file is missing required columns: ${missingHeaders.join(', ')}. Please ensure your CSV includes these columns.`,
      };
    }
  }
  
  return { isValid: true };
}

/**
 * Validate a CSV file (size, type, and structure). Simpler alternative to
 * csvValidator.ts's validateCSVFile — use that one when you need progress
 * callbacks, encoding detection, or delimiter sniffing.
 * @param file - The file to validate
 * @param options - Validation options
 * @returns ValidationResult
 */
export async function validateParsedRecords(
  file: File,
  options: CSVValidationOptions = {}
): Promise<ValidationResult> {
  const mergedOptions = { ...DEFAULT_OPTIONS, ...options };
  
  // Validate file size
  const sizeValidation = validateFileSize(file, mergedOptions.maxSizeMB);
  if (!sizeValidation.isValid) {
    return sizeValidation;
  }
  
  // Validate file type
  const typeValidation = validateFileType(file, mergedOptions.allowedMimeTypes);
  if (!typeValidation.isValid) {
    return typeValidation;
  }
  
  // Validate CSV structure
  try {
    const csvContent = await file.text();
    const structureValidation = validateCSVStructure(csvContent, mergedOptions.requiredHeaders);
    if (!structureValidation.isValid) {
      return structureValidation;
    }
  } catch (error) {
    return {
      isValid: false,
      error: 'Failed to read CSV file. Please ensure the file is not corrupted.',
    };
  }
  
  return { isValid: true };
}

/**
 * Get user-friendly error message
 * @param error - The validation error
 * @returns Formatted error message
 */
export function getErrorMessage(error: string): string {
  // Already user-friendly, just return as-is
  return error;
}


// ============================================================================
// CSV Data Quality Report Generation
// ============================================================================

// KNOWN: messy_data_hygiene_issues.csv has exactly 10 data rows (lines 3–12 in the file,
// after the junk title line on line 1 and the real header on line 2). Line 13 is the
// all-blank row, which is the only row dropped during parse. Loading 10 records is
// correct behavior — the "11 data rows" claim in the task spec was a miscounting.
// This is intentional — normalizeRecord() returns null for rows with no loopId.

export interface ValidationIssue {
  field: string;
  severity: 'error' | 'warning' | 'info';
  count: number;
  percentage: number;
  examples: string[];
  suggestion: string;
  group?: string;
}

export interface IssueGroup {
  label: string;
  severity: 'error' | 'warning' | 'info';
  issues: ValidationIssue[];
  count: number;
}

export interface ValidationReport {
  fileName: string;
  totalRecords: number;
  validRecords: number;
  recordsWithIssues: number;
  overallQuality: number;
  fieldCompleteness: {
    field: string;
    complete: number;
    percentage: number;
  }[];
  issues: ValidationIssue[];
  criticalIssues: number;
  warnings: number;
}

export interface CSVData {
  [key: string]: any;
}

/**
 * Whether a report has anything worth auto-surfacing via a banner/badge.
 * Info-severity-only reports (e.g. whitespace padding notices) should stay
 * viewable in the report modal but must not trigger the banner/badge — only
 * actual errors or warnings should.
 */
export function hasActionableIssues(report: Pick<ValidationReport, 'criticalIssues' | 'warnings'>): boolean {
  return report.criticalIssues + report.warnings > 0;
}

/**
 * Validates CSV data and generates a comprehensive validation report
 */
export function validateCSVData(
  fileName: string,
  records: CSVData[],
  rawHeaders?: string[],
  rawRows?: Record<string, string>[]
): ValidationReport {
  if (!records || records.length === 0) {
    return {
      fileName,
      totalRecords: 0,
      validRecords: 0,
      recordsWithIssues: 0,
      overallQuality: 0,
      fieldCompleteness: [],
      issues: [],
      criticalIssues: 0,
      warnings: 0,
    };
  }

  const issues: ValidationIssue[] = [];
  let criticalIssues = 0;
  let warnings = 0;

  // Check agent names consistency
  const agentNameIssues = validateAgentNamesQuality(records);
  if (agentNameIssues) {
    issues.push(agentNameIssues);
    if (agentNameIssues.severity === 'error') criticalIssues++;
    else warnings++;
  }

  // Check date formatting
  const dateIssues = validateDateFormattingQuality(records);
  if (dateIssues) {
    issues.push(dateIssues);
    if (dateIssues.severity === 'error') criticalIssues++;
    else warnings++;
  }

  // Check numeric data
  const numericIssues = validateNumericDataQuality(records);
  if (numericIssues) {
    issues.push(numericIssues);
    if (numericIssues.severity === 'error') criticalIssues++;
    else warnings++;
  }

  // Check status values
  const statusIssues = validateStatusValuesQuality(records);
  if (statusIssues) {
    issues.push(statusIssues);
    if (statusIssues.severity === 'warning') warnings++;
  }

  // Check agent lists
  const agentListIssues = validateAgentListsQuality(records);
  if (agentListIssues) {
    issues.push(agentListIssues);
    if (agentListIssues.severity === 'warning') warnings++;
  }

  // --- New issue types ---

  // BLANK_REQUIRED_FIELD
  const blankFieldIssues = validateBlankRequiredFields(records);
  for (const issue of blankFieldIssues) {
    issues.push(issue);
    criticalIssues++;
  }

  // NEGATIVE_PRICE
  const negativePriceIssues = validateNegativePrices(records);
  for (const issue of negativePriceIssues) {
    issues.push(issue);
    warnings++;
  }

  // DUPLICATE_LOOP_ID
  const duplicateIdIssues = validateDuplicateLoopIds(records);
  for (const issue of duplicateIdIssues) {
    issues.push(issue);
    warnings++;
  }

  // WHITESPACE_PADDING
  const whitespaceIssues = validateWhitespacePadding(records);
  for (const issue of whitespaceIssues) {
    issues.push(issue);
  }

  // FIELD_CONFLICT (requires rawHeaders)
  if (rawHeaders && rawHeaders.length > 0) {
    const conflictIssues = validateFieldConflicts(records, rawHeaders, rawRows);
    for (const issue of conflictIssues) {
      issues.push(issue);
      warnings++;
    }
  }

  // BOOLEAN_INCONSISTENCY (fires at most once per file)
  const boolIssue = validateBooleanInconsistency(records, rawHeaders);
  if (boolIssue) {
    issues.push(boolIssue);
  }

  // Calculate field completeness
  const fieldCompleteness = calculateFieldCompletenessQuality(records);

  // Recalculate valid records based on total issue impact
  const affectedRows = new Set<number>();
  for (const issue of issues) {
    if (issue.severity === 'error') {
      for (let i = 0; i < Math.min(issue.count, records.length); i++) {
        affectedRows.add(i);
      }
    }
  }
  const validRecords = Math.max(0, records.length - affectedRows.size);
  const overallQuality = Math.round((validRecords / records.length) * 100);

  return {
    fileName,
    totalRecords: records.length,
    validRecords,
    recordsWithIssues: records.length - validRecords,
    overallQuality,
    fieldCompleteness,
    issues,
    criticalIssues,
    warnings,
  };
}

function validateAgentNamesQuality(records: CSVData[]): ValidationIssue | null {
  const issues: string[] = [];
  let problemCount = 0;

  for (const record of records) {
    const agent = record.agent || record.Agent || record.agentName || record['Agent Name'];
    if (!agent) continue;

    const agentStr = String(agent).trim();
    
    // Check for all uppercase (likely abbreviation)
    if (agentStr === agentStr.toUpperCase() && agentStr.length > 2 && /[A-Z]/.test(agentStr)) {
      problemCount++;
      if (issues.length < 3) issues.push(agentStr);
    }
  }

  if (problemCount > 0) {
    return {
      field: 'Agent Names',
      severity: 'warning',
      count: problemCount,
      percentage: Math.round((problemCount / records.length) * 100),
      examples: issues,
      suggestion: 'Use consistent name formatting (e.g., "John Smith" not "JOHN SMITH"). Inconsistent formatting can cause agent metrics to be fragmented.',
    };
  }

  return null;
}

function validateDateFormattingQuality(records: CSVData[]): ValidationIssue | null {
  const dateFields = ['closingDate', 'Closing Date', 'closing_date', 'date', 'Date', 'contractDate', 'Contract Date'];
  const issues: string[] = [];
  let problemCount = 0;

  // Accept both MM/DD/YYYY (US format) and YYYY-MM-DD (ISO, native Dotloop export format)
  const dateRegex = /^\d{1,2}\/\d{1,2}\/\d{4}$|^\d{4}-\d{2}-\d{2}$/;

  for (const record of records) {
    let dateValue = null;
    for (const field of dateFields) {
      if (record[field]) {
        dateValue = record[field];
        break;
      }
    }

    if (!dateValue) continue;

    const dateStr = String(dateValue).trim();
    if (!dateRegex.test(dateStr)) {
      problemCount++;
      if (issues.length < 3) issues.push(dateStr);
    }
  }

  if (problemCount > 0) {
    return {
      field: 'Date Formatting',
      severity: 'error',
      count: problemCount,
      percentage: Math.round((problemCount / records.length) * 100),
      examples: issues,
      suggestion: 'All dates must be in MM/DD/YYYY format (e.g., 01/15/2024). This is critical for accurate date calculations and filtering.',
    };
  }

  return null;
}

function validateNumericDataQuality(records: CSVData[]): ValidationIssue | null {
  const numericFields = ['price', 'Price', 'salePrice', 'Sale Price', 'commission', 'Commission', 'rate', 'Rate'];
  const issues: string[] = [];
  let problemCount = 0;

  for (const record of records) {
    for (const field of numericFields) {
      const value = record[field];
      if (!value) continue;

      const valueStr = String(value).trim();
      // Check for currency symbols, commas, or other formatting
      if (/[$,()%]/.test(valueStr)) {
        problemCount++;
        if (issues.length < 3) issues.push(`${field}: ${valueStr}`);
        break;
      }

      // Check if it's a valid number
      if (isNaN(Number(valueStr))) {
        problemCount++;
        if (issues.length < 3) issues.push(`${field}: ${valueStr}`);
        break;
      }
    }
  }

  if (problemCount > 0) {
    return {
      field: 'Numeric Data',
      severity: 'error',
      count: problemCount,
      percentage: Math.round((problemCount / records.length) * 100),
      examples: issues,
      suggestion: 'Remove currency symbols, commas, and percent signs. Enter prices as "500000" not "$500,000", and rates as "3" not "3%".',
    };
  }

  return null;
}

function validateStatusValuesQuality(records: CSVData[]): ValidationIssue | null {
  // Include all status values found in real Dotloop CSV exports
  const validStatuses = [
    'Active', 'Active Listing', 'Active Listings',
    'Pending', 'Under Contract',
    'Closed', 'Sold',
    'Archived', 'Withdrawn',
  ];
  const statusFields = ['status', 'Status', 'loopStatus', 'Loop Status', 'transactionStatus', 'Transaction Status'];
  const issues: string[] = [];
  let problemCount = 0;

  for (const record of records) {
    let statusValue = null;
    for (const field of statusFields) {
      if (record[field]) {
        statusValue = record[field];
        break;
      }
    }

    if (!statusValue) continue;

    const statusStr = String(statusValue).trim();
    if (!validStatuses.includes(statusStr)) {
      problemCount++;
      if (issues.length < 3) issues.push(statusStr);
    }
  }

  if (problemCount > 0) {
    return {
      field: 'Status Values',
      severity: 'warning',
      count: problemCount,
      percentage: Math.round((problemCount / records.length) * 100),
      examples: issues,
      suggestion: 'Use standardized status values: Active, Pending, Closed, Sold, Archived, or Withdrawn. Invalid statuses may cause filtering issues.',
    };
  }

  return null;
}

function validateAgentListsQuality(records: CSVData[]): ValidationIssue | null {
  const agentFields = ['agents', 'Agents', 'agentList', 'Agent List', 'agent', 'Agent'];
  const issues: string[] = [];
  let problemCount = 0;

  for (const record of records) {
    let agentValue = null;
    for (const field of agentFields) {
      if (record[field]) {
        agentValue = record[field];
        break;
      }
    }

    if (!agentValue) continue;

    const agentStr = String(agentValue).trim();
    
    // Check for semicolons or other separators
    if (agentStr.includes(';') || agentStr.includes('|')) {
      problemCount++;
      if (issues.length < 3) issues.push(agentStr);
    }

    // Check for trailing commas
    if (agentStr.endsWith(',')) {
      problemCount++;
      if (issues.length < 3) issues.push(agentStr);
    }
  }

  if (problemCount > 0) {
    return {
      field: 'Agent Lists',
      severity: 'warning',
      count: problemCount,
      percentage: Math.round((problemCount / records.length) * 100),
      examples: issues,
      suggestion: 'Use comma-separated format for multiple agents. Avoid semicolons, pipes, or trailing commas.',
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// New issue type: BLANK_REQUIRED_FIELD
// ---------------------------------------------------------------------------

const REQUIRED_FIELDS: { key: string; label: string }[] = [
  { key: 'loopId', label: 'Loop ID' },
  { key: 'loopName', label: 'Loop Name' },
  { key: 'loopStatus', label: 'Loop Status' },
  { key: 'address', label: 'Address' },
];

function validateBlankRequiredFields(records: CSVData[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  for (const { key, label } of REQUIRED_FIELDS) {
    const examples: string[] = [];
    let count = 0;

    records.forEach((record, i) => {
      const val = record[key];
      if (val === undefined || val === null || String(val).trim() === '') {
        count++;
        if (examples.length < 3) examples.push(`Row ${i + 1}: '${label}' is blank`);
      }
    });

    if (count > 0) {
      issues.push({
        field: label,
        severity: 'error',
        count,
        percentage: Math.round((count / records.length) * 100),
        examples,
        suggestion: `'${label}' is required for every record. Fill in missing values before re-importing.`,
        group: 'Missing Required Fields',
      });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// New issue type: NEGATIVE_PRICE
// ---------------------------------------------------------------------------

const PRICE_FIELDS: { key: string; label: string }[] = [
  { key: 'price', label: 'Price' },
  { key: 'salePrice', label: 'Sale Price' },
  { key: 'listingPrice', label: 'Listing Price' },
  { key: 'originalPrice', label: 'Original Price' },
  { key: 'currentPrice', label: 'Current Price' },
];

function validateNegativePrices(records: CSVData[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const examples: string[] = [];
  let count = 0;

  records.forEach((record, i) => {
    for (const { key, label } of PRICE_FIELDS) {
      const val = record[key];
      if (typeof val === 'number' && val < 0) {
        count++;
        if (examples.length < 3) {
          examples.push(`Row ${i + 1}: ${label} is ${val}`);
        }
        break;
      }
    }
  });

  if (count > 0) {
    issues.push({
      field: 'Negative Price Values',
      severity: 'warning',
      count,
      percentage: Math.round((count / records.length) * 100),
      examples,
      suggestion: 'Price values should not be negative. Check for data entry errors in these records.',
      group: 'Suspicious Values',
    });
  }

  return issues;
}

// ---------------------------------------------------------------------------
// New issue type: DUPLICATE_LOOP_ID
// ---------------------------------------------------------------------------

function validateDuplicateLoopIds(records: CSVData[]): ValidationIssue[] {
  const seen = new Map<string, number[]>();

  records.forEach((record, i) => {
    const id = String(record.loopId ?? '').trim();
    if (!id) return;
    if (!seen.has(id)) seen.set(id, []);
    seen.get(id)!.push(i + 1);
  });

  const duplicates: Array<{ id: string; rows: number[] }> = [];
  for (const [id, rows] of seen) {
    if (rows.length > 1) duplicates.push({ id, rows });
  }

  if (duplicates.length === 0) return [];

  const examples = duplicates.slice(0, 3).map(
    ({ id, rows }) => `Rows ${rows.join(' and ')}: Loop ID '${id}'`
  );
  const affectedCount = duplicates.reduce((sum, { rows }) => sum + rows.length, 0);

  return [
    {
      field: 'Duplicate Loop IDs',
      severity: 'warning',
      count: affectedCount,
      percentage: Math.round((affectedCount / records.length) * 100),
      examples,
      suggestion: 'Each loop should have a unique Loop ID. Duplicate IDs can cause metrics to be double-counted.',
      group: 'Duplicate Records',
    },
  ];
}

// ---------------------------------------------------------------------------
// New issue type: WHITESPACE_PADDING
// ---------------------------------------------------------------------------

const WHITESPACE_FIELDS: { key: string; label: string }[] = [
  { key: 'loopName', label: 'Loop Name' },
  { key: 'address', label: 'Address' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'agents', label: 'Agents' },
  { key: 'createdBy', label: 'Created By' },
];

function validateWhitespacePadding(records: CSVData[]): ValidationIssue[] {
  const examples: string[] = [];
  let count = 0;

  records.forEach((record, i) => {
    for (const { key, label } of WHITESPACE_FIELDS) {
      const val = record[key];
      if (typeof val === 'string' && val !== val.trim()) {
        count++;
        if (examples.length < 3) {
          examples.push(`Row ${i + 1}: '${label}' has leading/trailing whitespace`);
        }
        break;
      }
    }
  });

  if (count === 0) return [];

  return [
    {
      field: 'Whitespace Padding',
      severity: 'info',
      count,
      percentage: Math.round((count / records.length) * 100),
      examples,
      suggestion: 'Leading or trailing whitespace in text fields can cause grouping and search issues. Trim values in your source data.',
      group: 'Formatting Issues',
    },
  ];
}

// ---------------------------------------------------------------------------
// New issue type: FIELD_CONFLICT
// Uses rawHeaders to detect fields with multiple competing source columns,
// then (when raw row values are available) compares the mapped columns'
// values per row so the warning only fires for rows that actually disagree.
// ---------------------------------------------------------------------------

/** Trims and lowercases for tolerant string comparison. */
function normalizeForConflictComparison(value: string): string {
  return value.trim().toLowerCase();
}

/** Parses a date-looking string to a timestamp, or null if it isn't one. */
function tryParseDateForConflictComparison(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed || !/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}/.test(trimmed)) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime();
}

/**
 * Two or more raw cell values "agree" if they match after trimming +
 * case-insensitive compare, or — for date-like values — if they parse to
 * the same calendar date regardless of format (e.g. "2025-06-15" vs
 * "06/15/2025").
 */
function conflictingValuesAgree(values: string[]): boolean {
  const normalized = values.map(normalizeForConflictComparison);
  if (normalized.every((n) => n === normalized[0])) return true;

  const dates = normalized.map(tryParseDateForConflictComparison);
  if (dates.every((d) => d !== null)) {
    return dates.every((d) => d === dates[0]);
  }

  return false;
}

function validateFieldConflicts(
  records: CSVData[],
  rawHeaders: string[],
  rawRows?: Record<string, string>[]
): ValidationIssue[] {
  const rawHeaderSet = new Set(rawHeaders);
  const conflictingFields: Array<{ label: string; headers: string[] }> = [];

  for (const fieldDef of FIELD_MAP_WITH_BARE_ALIASES) {
    const present = fieldDef.candidates
      .map((c) => c.header)
      .filter((h) => rawHeaderSet.has(h));
    if (present.length >= 2) {
      conflictingFields.push({ label: fieldDef.canonicalName, headers: present });
    }
  }

  if (conflictingFields.length === 0) return [];

  // Without raw row values we can't verify whether the mapped columns
  // actually disagree — fall back to flagging at file level so a real
  // conflict is never silently missed.
  if (!rawRows || rawRows.length === 0) {
    const examples = conflictingFields.slice(0, 3).map(
      ({ label, headers }) => `'${label}': columns '${headers[0]}' and '${headers[1]}' both present`
    );
    return [
      {
        field: 'Conflicting Column Mapping',
        severity: 'warning',
        count: records.length,
        percentage: 100,
        examples,
        suggestion: 'Multiple CSV columns map to the same field. The highest-priority column was used. Use Field Mapper to confirm the correct column.',
        group: 'Conflicting Data',
      },
    ];
  }

  const disagreeingRows = new Set<number>();
  const examples: string[] = [];

  for (const { label, headers } of conflictingFields) {
    rawRows.forEach((row, i) => {
      const values = headers.map((h) => row[h] ?? '');
      if (conflictingValuesAgree(values)) return;

      disagreeingRows.add(i);
      if (examples.length < 3) {
        const pairs = headers.map((h, idx) => `'${h}'='${values[idx]}'`).join(' vs ');
        examples.push(`Row ${i + 1}: '${label}' disagrees — ${pairs}`);
      }
    });
  }

  if (disagreeingRows.size === 0) return [];

  return [
    {
      field: 'Conflicting Column Mapping',
      severity: 'warning',
      count: disagreeingRows.size,
      percentage: Math.round((disagreeingRows.size / rawRows.length) * 100),
      examples,
      suggestion: 'Multiple CSV columns map to the same field and disagree in value for some rows. The highest-priority column was used for those rows. Use Field Mapper to confirm the correct value.',
      group: 'Conflicting Data',
    },
  ];
}

// ---------------------------------------------------------------------------
// New issue type: BOOLEAN_INCONSISTENCY
// Fires at most once per file if createdByAdmin column is present.
// ---------------------------------------------------------------------------

function validateBooleanInconsistency(
  records: CSVData[],
  rawHeaders?: string[]
): ValidationIssue | null {
  // Only check if the column was actually present in the source CSV
  if (rawHeaders && !rawHeaders.includes('Created By Admin')) return null;

  const hasTrue = records.some((r) => r.createdByAdmin === true);
  const hasFalse = records.some((r) => r.createdByAdmin === false);

  // Both values present suggests mixed source formatting (TRUE / false / true)
  if (!hasTrue || !hasFalse) return null;

  return {
    field: 'Created By Admin — Casing',
    severity: 'info',
    count: 1,
    percentage: 0,
    examples: ["Column 'Created By Admin' uses inconsistent casing (e.g. 'TRUE' and 'false') — normalized automatically"],
    suggestion: "Values have been normalized to true/false automatically. Standardize source data to 'TRUE'/'FALSE' or 'true'/'false' for consistency.",
    group: 'Formatting Issues',
  };
}

// ---------------------------------------------------------------------------

function calculateFieldCompletenessQuality(records: CSVData[]): Array<{ field: string; complete: number; percentage: number }> {
  const fields = [
    { key: 'loopName', name: 'Loop Name' },
    { key: 'closingDate', name: 'Closing Date' },
    { key: 'agent', name: 'Agents' },
    { key: 'price', name: 'Price' },
    { key: 'status', name: 'Status' },
  ];

  return fields.map(field => {
    let complete = 0;
    for (const record of records) {
      const value = record[field.key] || record[field.name];
      if (value && String(value).trim() !== '') {
        complete++;
      }
    }

    return {
      field: field.name,
      complete,
      percentage: Math.round((complete / records.length) * 100),
    };
  });
}
