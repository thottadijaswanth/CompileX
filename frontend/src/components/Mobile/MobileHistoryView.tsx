import React from 'react';
import { Code2, History, Trash2 } from 'lucide-react';
import type { ExecutionHistoryEntry } from '../../types/ide';

interface MobileHistoryViewProps {
  entries: ExecutionHistoryEntry[];
  onClear: () => void;
  onBackToEditor: () => void;
}

export const MobileHistoryView: React.FC<MobileHistoryViewProps> = ({
  entries,
  onClear,
  onBackToEditor,
}) => {
  return (
    <div className="cx-mobile-view">
      <div className="cx-mobile-view-header">
        <div className="cx-mobile-view-title">
          <History size={15} style={{ color: 'var(--accent)' }} />
          <span>Execution History</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {entries.length > 0 && (
            <button type="button" className="cx-btn" onClick={onClear}>
              <Trash2 size={13} /> Clear
            </button>
          )}
          <button type="button" className="cx-btn" onClick={onBackToEditor}>
            <Code2 size={13} /> Editor
          </button>
        </div>
      </div>

      <div className="cx-mobile-view-body">
        {entries.length === 0 ? (
          <div className="cx-mobile-card">
            <div className="cx-mobile-muted">
              No executions recorded yet. Run a program from the toolbar, Terminal, or Test Cases
              to track results here.
            </div>
          </div>
        ) : (
          entries.map((entry) => {
            const isOk = entry.status === 'completed' || entry.status === 'passed';
            return (
              <div key={entry.id} className="cx-mobile-card">
                <div className="cx-mobile-card-row">
                  <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}>
                    {entry.entryFile}
                  </strong>
                  <span
                    className="cx-status-pill"
                    style={{
                      color: isOk ? 'var(--success)' : 'var(--danger)',
                      fontWeight: 600,
                    }}
                  >
                    {entry.status}
                  </span>
                </div>
                <div
                  className="cx-mobile-muted"
                  style={{ display: 'flex', gap: 10, fontSize: 11.5, flexWrap: 'wrap' }}
                >
                  <span>{entry.language.toUpperCase()}</span>
                  <span>via {entry.origin}</span>
                  {entry.durationMs !== null && <span>{entry.durationMs} ms</span>}
                  {entry.exitCode !== null && <span>exit {entry.exitCode}</span>}
                  <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                </div>
                {entry.outputPreview.trim() && (
                  <pre className="cx-tc-pre" style={{ marginTop: 4 }}>
                    {entry.outputPreview.trim()}
                  </pre>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
