import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, AlertTriangle, Info, X, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ValidationReport, ValidationIssue, IssueGroup } from '@/lib/csvValidation';

interface CSVValidationReportModalProps {
  isOpen: boolean;
  report: ValidationReport | null;
  onClose: () => void;
  onProceed: () => void;
  isLoading?: boolean;
}

function computeIssueGroups(issues: ValidationIssue[]): IssueGroup[] {
  const groupMap = new Map<string, ValidationIssue[]>();

  for (const issue of issues) {
    const label = issue.group ?? 'General Issues';
    if (!groupMap.has(label)) groupMap.set(label, []);
    groupMap.get(label)!.push(issue);
  }

  const groups: IssueGroup[] = [];
  for (const [label, groupIssues] of groupMap) {
    const worstSeverity = groupIssues.some((i) => i.severity === 'error')
      ? 'error'
      : groupIssues.some((i) => i.severity === 'warning')
      ? 'warning'
      : 'info';
    groups.push({
      label,
      severity: worstSeverity,
      issues: groupIssues,
      count: groupIssues.reduce((s, i) => s + i.count, 0),
    });
  }

  // Sort: errors first, then warnings, then info
  const order = { error: 0, warning: 1, info: 2 };
  groups.sort((a, b) => order[a.severity] - order[b.severity]);

  return groups;
}

export function CSVValidationReportModal({
  isOpen,
  report,
  onClose,
  onProceed,
  isLoading = false,
}: CSVValidationReportModalProps) {
  const groups = report ? computeIssueGroups(report.issues) : [];

  // Errors open by default, info collapsed by default
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);

  // Re-initialise when report changes
  React.useEffect(() => {
    if (!report) return;
    const defaultOpen = computeIssueGroups(report.issues)
      .filter((g) => g.severity !== 'info')
      .map((g) => g.label);
    setExpandedGroups(defaultOpen);
  }, [report?.fileName]);

  if (!isOpen || !report) return null;

  const toggleGroup = (label: string) => {
    setExpandedGroups((prev) =>
      prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label]
    );
  };

  const getQualityColor = (quality: number) => {
    if (quality >= 90) return 'text-emerald-500';
    if (quality >= 70) return 'text-yellow-500';
    return 'text-red-500';
  };

  const getQualityBgColor = (quality: number) => {
    if (quality >= 90) return 'bg-emerald-500/10';
    if (quality >= 70) return 'bg-yellow-500/10';
    return 'bg-red-500/10';
  };

  const getSeverityIcon = (severity: 'error' | 'warning' | 'info') => {
    switch (severity) {
      case 'error':
        return <AlertCircle className="w-4 h-4 text-red-500" />;
      case 'warning':
        return <AlertTriangle className="w-4 h-4 text-yellow-500" />;
      case 'info':
        return <Info className="w-4 h-4 text-blue-500" />;
    }
  };

  const getSeverityGroupStyle = (severity: 'error' | 'warning' | 'info') => {
    switch (severity) {
      case 'error':
        return 'border-red-500/30 bg-red-500/5';
      case 'warning':
        return 'border-yellow-500/30 bg-yellow-500/5';
      case 'info':
        return 'border-blue-500/20 bg-blue-500/5';
    }
  };

  const canProceed = report.overallQuality >= 70 || report.criticalIssues === 0;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-background border border-border rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-card border-b border-border p-6 flex items-center justify-between">
          <div>
            <h2 className="text-2xl font-bold text-foreground">Data Quality Report</h2>
            <p className="text-sm text-foreground/70 mt-1">{report.fileName}</p>
          </div>
          <button
            onClick={onClose}
            className="text-foreground/50 hover:text-foreground transition-colors"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {/* Overall Quality Summary */}
          <div className={`${getQualityBgColor(report.overallQuality)} border border-border rounded-lg p-6`}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-foreground">Overall Data Quality</h3>
              <div className={`text-4xl font-bold ${getQualityColor(report.overallQuality)}`}>
                {report.overallQuality.toFixed(0)}%
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4 text-sm">
              <div>
                <p className="text-foreground/70">Total Records</p>
                <p className="text-xl font-semibold text-foreground">{report.totalRecords}</p>
              </div>
              <div>
                <p className="text-foreground/70">Valid Records</p>
                <p className="text-xl font-semibold text-emerald-500">{report.validRecords}</p>
              </div>
              <div>
                <p className="text-foreground/70">With Issues</p>
                <p className="text-xl font-semibold text-yellow-500">{report.recordsWithIssues}</p>
              </div>
            </div>
          </div>

          {/* Field Completeness */}
          <div>
            <h3 className="text-lg font-semibold text-foreground mb-4">Field Completeness</h3>
            <div className="space-y-3">
              {report.fieldCompleteness.map((field) => (
                <div key={field.field}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-medium text-foreground">{field.field}</span>
                    <span className={`text-sm font-semibold ${getQualityColor(field.percentage)}`}>
                      {field.percentage.toFixed(0)}%
                    </span>
                  </div>
                  <div className="w-full bg-muted rounded-full h-2">
                    <div
                      className={`h-2 rounded-full transition-all ${
                        field.percentage >= 90
                          ? 'bg-emerald-500'
                          : field.percentage >= 70
                          ? 'bg-yellow-500'
                          : 'bg-red-500'
                      }`}
                      style={{ width: `${field.percentage}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Grouped Issues */}
          {groups.length > 0 && (
            <div>
              <h3 className="text-lg font-semibold text-foreground mb-4">
                Issues Found ({report.criticalIssues} error{report.criticalIssues !== 1 ? 's' : ''},{' '}
                {report.warnings} warning{report.warnings !== 1 ? 's' : ''})
              </h3>
              <div className="space-y-3">
                {groups.map((group) => {
                  const isExpanded = expandedGroups.includes(group.label);
                  return (
                    <Card
                      key={group.label}
                      className={`border overflow-hidden ${getSeverityGroupStyle(group.severity)}`}
                    >
                      {/* Group header — clicking toggles all issues in the group */}
                      <button
                        onClick={() => toggleGroup(group.label)}
                        className="w-full p-4 flex items-center justify-between hover:bg-black/5 transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          {getSeverityIcon(group.severity)}
                          <div className="text-left">
                            <p className="font-semibold text-foreground">{group.label}</p>
                            <p className="text-xs text-foreground/60">
                              {group.issues.length} issue type{group.issues.length !== 1 ? 's' : ''},{' '}
                              {group.count} occurrence{group.count !== 1 ? 's' : ''}
                            </p>
                          </div>
                        </div>
                        <ChevronDown
                          className={`w-5 h-5 text-foreground/50 transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {isExpanded && (
                        <div className="border-t border-border/50 divide-y divide-border/30">
                          {group.issues.map((issue, idx) => (
                            <div key={idx} className="p-4 bg-background/40 space-y-2">
                              <div className="flex items-start gap-2">
                                {getSeverityIcon(issue.severity)}
                                <div className="flex-1">
                                  <p className="font-medium text-sm text-foreground">{issue.field}</p>
                                  <p className="text-xs text-foreground/60 mt-0.5">{issue.suggestion}</p>
                                </div>
                                <span className="text-xs text-foreground/50 shrink-0">
                                  {issue.count} record{issue.count !== 1 ? 's' : ''}
                                  {issue.percentage > 0 ? ` (${issue.percentage}%)` : ''}
                                </span>
                              </div>
                              {issue.examples.length > 0 && (
                                <div className="pl-6">
                                  <div className="bg-muted rounded p-2 text-xs text-foreground/70 space-y-1 max-h-24 overflow-y-auto">
                                    {issue.examples.map((example, eIdx) => (
                                      <div key={eIdx}>• {example}</div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {/* Success Message */}
          {report.issues.length === 0 && (
            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-4 flex items-center gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-500 flex-shrink-0" />
              <div>
                <p className="font-semibold text-emerald-600">Perfect! Your data looks great</p>
                <p className="text-sm text-emerald-600/70">No issues detected. Ready to proceed with analysis.</p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 bg-card border-t border-border p-6 flex gap-3 justify-end">
          <Button variant="outline" onClick={onClose} disabled={isLoading}>
            Dismiss
          </Button>
          <Button
            onClick={onProceed}
            disabled={isLoading || (!canProceed && report.criticalIssues > 0)}
            className="bg-primary hover:bg-primary/90"
          >
            {isLoading ? 'Processing...' : canProceed ? 'Proceed with Analysis' : 'Fix Issues First'}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default CSVValidationReportModal;
