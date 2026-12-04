import React from 'react';
import { Copy, ListChecks, Play, Plus, Trash2 } from 'lucide-react';
import type { TestCase } from '../../types/ide';
import {
  hasExpectedOutput,
  type ComparisonMode,
  type TestCaseExecutionResult,
  type TestCaseResultStatus,
} from '../../utils/testCases';

interface TestCasesPanelProps {
  testCases: TestCase[];
  results: Record<string, TestCaseExecutionResult>;
  comparisonMode: ComparisonMode;
  isRunningAll: boolean;
  canRun: boolean;
  batchError: string | null;
  onChangeComparisonMode: (mode: ComparisonMode) => void;
  onAdd: () => void;
  onUpdate: (id: string, partial: Partial<Pick<TestCase, 'name' | 'input' | 'expectedOutput'>>) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onRunOne: (id: string) => void;
  onRunAll: () => void;
}

const STATUS_BADGE: Record<TestCaseResultStatus, { label: string; color: string }> = {
  idle: { label: 'Pending', color: 'var(--text-muted)' },
  running: { label: 'Running...', color: 'var(--accent)' },
  passed: { label: 'Passed', color: 'var(--success)' },
  failed: { label: 'Failed', color: 'var(--danger)' },
  executed: { label: 'Executed', color: 'var(--accent)' },
  compilation_error: { label: 'Compilation Error', color: 'var(--danger)' },
  runtime_error: { label: 'Runtime Error', color: 'var(--danger)' },
  timeout: { label: 'Time Limit Exceeded', color: 'var(--warning)' },
  output_limit_exceeded: { label: 'Output Limit Exceeded', color: 'var(--warning)' },
  error: { label: 'Error', color: 'var(--danger)' },
};

export const TestCasesPanel: React.FC<TestCasesPanelProps> = ({
  testCases,
  results,
  comparisonMode,
  isRunningAll,
  canRun,
  batchError,
  onChangeComparisonMode,
  onAdd,
  onUpdate,
  onDuplicate,
  onDelete,
  onRunOne,
  onRunAll,
}) => {
  const resultList = testCases.map((tc) => results[tc.id]).filter(Boolean);
  const passedCount = resultList.filter((r) => r?.status === 'passed').length;
  const failedCount = resultList.filter(
    (r) =>
      r?.status === 'failed' ||
      r?.status === 'compilation_error' ||
      r?.status === 'runtime_error' ||
      r?.status === 'timeout' ||
      r?.status === 'output_limit_exceeded' ||
      r?.status === 'error',
  ).length;
  const executedCount = resultList.filter((r) => r?.status === 'executed').length;

  return (
    <div className="cx-tc-root">
      <div className="cx-tc-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="cx-btn" onClick={onAdd}>
            <Plus size={13} /> Add Test Case
          </button>

          <button
            type="button"
            className="cx-btn cx-btn-primary"
            disabled={!canRun || testCases.length === 0 || isRunningAll}
            onClick={onRunAll}
          >
            <ListChecks size={13} /> {isRunningAll ? 'Running All...' : 'Run All'}
          </button>

          <select
            aria-label="Output comparison mode"
            className="cx-select"
            value={comparisonMode}
            onChange={(e) => onChangeComparisonMode(e.target.value as ComparisonMode)}
          >
            <option value="normalized">Compare: Normalized (ignore trailing whitespace)</option>
            <option value="strict">Compare: Strict (exact)</option>
          </select>
        </div>

        <div className="cx-tc-summary">
          <span>Total: {testCases.length}</span>
          <span style={{ color: 'var(--success)' }}>Passed: {passedCount}</span>
          <span style={{ color: 'var(--danger)' }}>Failed: {failedCount}</span>
          <span style={{ color: 'var(--accent)' }}>Executed: {executedCount}</span>
        </div>
      </div>

      {batchError && (
        <div
          role="alert"
          style={{
            padding: '6px 12px',
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
            fontSize: 12,
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          {batchError}
        </div>
      )}

      {testCases.length === 0 ? (
        <div className="cx-empty-editor" style={{ padding: 20 }}>
          <p style={{ margin: 0 }}>
            No test cases yet. Click <strong>Add Test Case</strong> to create custom inputs and
            optional expected outputs.
          </p>
        </div>
      ) : (
        <div className="cx-tc-split">
          <div className="cx-tc-pane" aria-label="Test cases input section">
            <div className="cx-tc-pane-title">Input Section</div>
            <div className="cx-tc-list">
              {testCases.map((tc) => (
                <div key={tc.id} className="cx-tc-card">
                  <div className="cx-tc-card-head">
                    <input
                      type="text"
                      aria-label={`Test case name for ${tc.name}`}
                      className="cx-input"
                      style={{ height: 28, maxWidth: 180, fontWeight: 600 }}
                      value={tc.name}
                      onChange={(e) => onUpdate(tc.id, { name: e.target.value })}
                    />

                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="cx-btn"
                        style={{ height: 26, padding: '0 8px' }}
                        disabled={!canRun || isRunningAll}
                        onClick={() => onRunOne(tc.id)}
                        title={`Run ${tc.name}`}
                        aria-label={`Run ${tc.name}`}
                      >
                        <Play size={12} /> Run
                      </button>
                      <button
                        type="button"
                        className="cx-icon-btn"
                        style={{ width: 26, height: 26 }}
                        onClick={() => onDuplicate(tc.id)}
                        title={`Duplicate ${tc.name}`}
                        aria-label={`Duplicate ${tc.name}`}
                      >
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        className="cx-icon-btn"
                        style={{ width: 26, height: 26, color: 'var(--danger)' }}
                        onClick={() => onDelete(tc.id)}
                        title={`Delete ${tc.name}`}
                        aria-label={`Delete ${tc.name}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="cx-tc-fields">
                    <div className="cx-field">
                      <label htmlFor={`tc-in-${tc.id}`}>Input (stdin)</label>
                      <textarea
                        id={`tc-in-${tc.id}`}
                        className="cx-textarea"
                        rows={2}
                        placeholder="Standard input..."
                        value={tc.input}
                        onChange={(e) => onUpdate(tc.id, { input: e.target.value })}
                      />
                    </div>
                    <div className="cx-field">
                      <label htmlFor={`tc-exp-${tc.id}`}>Expected Output (optional)</label>
                      <textarea
                        id={`tc-exp-${tc.id}`}
                        className="cx-textarea"
                        rows={2}
                        placeholder="Leave empty to run without comparison"
                        value={tc.expectedOutput ?? ''}
                        onChange={(e) => onUpdate(tc.id, { expectedOutput: e.target.value })}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="cx-tc-pane" aria-label="Test cases output section">
            <div className="cx-tc-pane-title">Output Section</div>
            <div className="cx-tc-list">
              {testCases.map((tc) => {
                const res = results[tc.id];
                const status: TestCaseResultStatus = res?.status ?? 'idle';
                const badge = STATUS_BADGE[status];
                const expectedDisplay = hasExpectedOutput(tc)
                  ? (tc.expectedOutput ?? '')
                  : 'Not provided';

                return (
                  <div key={tc.id} className="cx-tc-card">
                    <div className="cx-tc-card-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong>{tc.name}</strong>
                        <span
                          className="cx-status-pill"
                          style={{ color: badge.color, fontWeight: 600 }}
                        >
                          {badge.label}
                        </span>
                      </div>
                      {res?.durationMs !== null && res?.durationMs !== undefined && (
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {res.durationMs} ms
                        </span>
                      )}
                    </div>

                    <div className="cx-tc-fields">
                      <div className="cx-field">
                        <label>Expected</label>
                        <pre className="cx-tc-pre">{expectedDisplay}</pre>
                      </div>
                      <div className="cx-field">
                        <label>Actual</label>
                        <pre className="cx-tc-pre">
                          {res ? res.actualOutput || '(empty)' : 'Not run yet'}
                        </pre>
                      </div>
                    </div>

                    {res?.stderr && (
                      <div className="cx-field" style={{ marginTop: 6 }}>
                        <label style={{ color: 'var(--danger)' }}>Errors / Diagnostics</label>
                        <pre className="cx-tc-pre" style={{ color: 'var(--danger)' }}>
                          {res.stderr}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
