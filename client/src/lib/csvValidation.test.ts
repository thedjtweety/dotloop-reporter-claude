import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  validateFileSize,
  validateFileType,
  validateCSVStructure,
  validateParsedRecords,
  validateCSVData,
} from './csvValidation';
import { parseCSV, parseCSVRaw } from './csvParser';

describe('CSV Validation Utility', () => {
  describe('validateFileSize', () => {
    it('should pass for files under the size limit', () => {
      const file = new File(['test data'], 'test.csv', { type: 'text/csv' });
      const result = validateFileSize(file, 10);
      expect(result.isValid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should fail for files exceeding the size limit', () => {
      // Create a file larger than 10MB
      const largeData = new Array(11 * 1024 * 1024).fill('a').join('');
      const file = new File([largeData], 'large.csv', { type: 'text/csv' });
      const result = validateFileSize(file, 10);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('exceeds maximum allowed size');
    });

    it('should use custom size limit', () => {
      // Create a file that's 2KB (larger than 1KB limit)
      const largeData = new Array(2 * 1024).fill('a').join('');
      const file = new File([largeData], 'test.csv', { type: 'text/csv' });
      const result = validateFileSize(file, 0.001); // 1KB limit
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('exceeds maximum allowed size');
    });
  });

  describe('validateFileType', () => {
    it('should pass for CSV files', () => {
      const file = new File(['test data'], 'test.csv', { type: 'text/csv' });
      const result = validateFileType(file);
      expect(result.isValid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should fail for non-CSV files', () => {
      const file = new File(['test data'], 'test.txt', { type: 'text/plain' });
      const result = validateFileType(file);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('Invalid file type');
    });

    it('should fail for files without CSV extension', () => {
      const file = new File(['test data'], 'test.json', { type: 'text/csv' });
      const result = validateFileType(file);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('Invalid file type');
    });

    it('should accept various CSV MIME types', () => {
      const mimeTypes = ['text/csv', 'application/csv', 'text/plain'];
      mimeTypes.forEach(mimeType => {
        const file = new File(['test data'], 'test.csv', { type: mimeType });
        const result = validateFileType(file, mimeTypes);
        expect(result.isValid).toBe(true);
      });
    });
  });

  describe('validateCSVStructure', () => {
    it('should pass for valid CSV with headers and data', () => {
      const csvContent = 'Name,Email,Phone\nJohn,john@example.com,123-456-7890\n';
      const result = validateCSVStructure(csvContent);
      expect(result.isValid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should fail for empty CSV', () => {
      const result = validateCSVStructure('');
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('empty');
    });

    it('should fail for CSV with only headers', () => {
      const csvContent = 'Name,Email,Phone\n';
      const result = validateCSVStructure(csvContent);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('at least a header row and one data row');
    });

    it('should check for required headers', () => {
      const csvContent = 'Name,Email\nJohn,john@example.com\n';
      const result = validateCSVStructure(csvContent, ['Name', 'Email', 'Phone']);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('missing required columns');
      expect(result.error).toContain('Phone');
    });

    it('should handle quoted headers', () => {
      const csvContent = '"Name","Email","Phone"\nJohn,john@example.com,123-456-7890\n';
      const result = validateCSVStructure(csvContent);
      expect(result.isValid).toBe(true);
    });

    it('should be case-insensitive for required headers', () => {
      const csvContent = 'name,email,phone\nJohn,john@example.com,123-456-7890\n';
      const result = validateCSVStructure(csvContent, ['Name', 'Email', 'Phone']);
      expect(result.isValid).toBe(true);
    });
  });

  describe('validateParsedRecords', () => {
    it('should validate a complete valid CSV file', async () => {
      const csvContent = 'Name,Email\nJohn,john@example.com\n';
      const file = new File([csvContent], 'test.csv', { type: 'text/csv' });
      const result = await validateParsedRecords(file);
      expect(result.isValid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should fail if file size exceeds limit', async () => {
      const largeData = new Array(11 * 1024 * 1024).fill('a').join('');
      const file = new File([largeData], 'large.csv', { type: 'text/csv' });
      const result = await validateParsedRecords(file, { maxSizeMB: 10 });
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('exceeds maximum allowed size');
    });

    it('should fail if file type is invalid', async () => {
      const file = new File(['test data'], 'test.txt', { type: 'text/plain' });
      const result = await validateParsedRecords(file);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('Invalid file type');
    });

    it('should fail if CSV structure is invalid', async () => {
      const csvContent = 'Name,Email\n'; // Only headers
      const file = new File([csvContent], 'test.csv', { type: 'text/csv' });
      const result = await validateParsedRecords(file);
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('at least a header row and one data row');
    });

    it('should validate required headers', async () => {
      const csvContent = 'Name,Email\nJohn,john@example.com\n';
      const file = new File([csvContent], 'test.csv', { type: 'text/csv' });
      const result = await validateParsedRecords(file, {
        requiredHeaders: ['Name', 'Email', 'Phone'],
      });
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('missing required columns');
    });

    it('should use custom max size option', async () => {
      // Create a file that's 2KB (larger than 1KB limit)
      const largeData = new Array(2 * 1024).fill('a').join('');
      const file = new File([largeData], 'test.csv', { type: 'text/csv' });
      const result = await validateParsedRecords(file, { maxSizeMB: 0.001 });
      expect(result.isValid).toBe(false);
      expect(result.error).toContain('exceeds maximum allowed size');
    });
  });

  describe('validateCSVData — Conflicting Column Mapping (real upload flow)', () => {
    // Mirrors what Home.tsx does on upload: parseCSVRaw() for headers/rows,
    // parseCSV() for normalized records, then validateCSVData() with all three.
    function runUploadFlow(fixtureFileName: string) {
      const absolute = resolve(__dirname, '../../../test-fixtures/csv', fixtureFileName);
      const text = readFileSync(absolute, 'utf-8');
      const { headers: rawHeaders, rows: rawRows } = parseCSVRaw(text);
      const records = parseCSV(text);
      return validateCSVData(fixtureFileName, records, rawHeaders, rawRows);
    }

    it('good_full_export.csv: Closing Date and Contract Dates/Closing Date agree on every row — 0 warnings', () => {
      const report = runUploadFlow('good_full_export.csv');
      const conflictIssue = report.issues.find((i) => i.field === 'Conflicting Column Mapping');
      expect(conflictIssue).toBeUndefined();
      expect(report.warnings).toBe(0);
    });

    it('messy_data_hygiene_issues.csv: still flags the rows that genuinely disagree (listingDate row 5, leadSource row 6)', () => {
      const report = runUploadFlow('messy_data_hygiene_issues.csv');
      const conflictIssue = report.issues.find((i) => i.field === 'Conflicting Column Mapping');
      expect(conflictIssue).toBeDefined();
      if (!conflictIssue) return;

      // 2 of 11 raw rows actually disagree — not a blanket 100%/all-records claim.
      expect(conflictIssue.count).toBe(2);
      expect(conflictIssue.percentage).toBeLessThan(100);
      expect(conflictIssue.examples.some((e) => e.includes('Row 5'))).toBe(true);
      expect(conflictIssue.examples.some((e) => e.includes('Row 6'))).toBe(true);
    });

    it('messy_data_hygiene_issues.csv: other hygiene issue types are unaffected by this change', () => {
      const report = runUploadFlow('messy_data_hygiene_issues.csv');
      // Sanity check that the fix didn't collapse the report to just the one issue type.
      const otherIssues = report.issues.filter((i) => i.field !== 'Conflicting Column Mapping');
      expect(otherIssues.length).toBeGreaterThan(0);
    });
  });
});
