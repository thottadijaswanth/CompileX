import React, { useState } from 'react';
import { Bug, CheckCircle2, Code2, Play, ShieldCheck, XCircle } from 'lucide-react';
import type { FileSystemNode, LanguageId } from '../../types/ide';
import { buildSourceSnapshot } from '../../services/executionClient';
import { getBrowserRunner } from '../../runtime/runnerRegistry';
import { generateExecutionId } from '../../runtime/executionContext';
import type { InteractiveRunState } from '../../hooks/useInteractiveRun';

interface MobileDiagnosticsViewProps {
  projectId: string;
  projectNodes: FileSystemNode[];
  activeFilePath: string | null;
  language: LanguageId;
  runState: InteractiveRunState;
  onBackToEditor: () => void;
  onOpenConsole: () => void;
}

export const MobileDiagnosticsView: React.FC<MobileDiagnosticsViewProps> = ({
  projectId,
  projectNodes,
  activeFilePath,
  language,
  runState,
  onBackToEditor,
  onOpenConsole,
}) => {
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<{
    ok: boolean;
    summary: string;
    details: string;
    durationMs: number;
  } | null>(null);

  const handleRunSyntaxCheck = async () => {
    if (!activeFilePath || checking) return;
    setChecking(true);
    try {
      const files = buildSourceSnapshot(projectNodes);
      if (language === 'python') {
        const entry = files.find(
          (f) => f.path.toLowerCase() === activeFilePath.toLowerCase(),
        );
        const runner = getBrowserRunner('python');
        const checkFiles = [
          ...files.filter((f) => f.path !== '__compilex_syntax_check__.py'),
          {
            path: '__compilex_syntax_check__.py',
            content: `import py_compile\npy_compile.compile(${JSON.stringify(
              entry?.path ?? activeFilePath,
            )}, doraise=True)\nprint("Syntax OK")\n`,
          },
        ];
        const res = await runner.runBatch({
          executionId: generateExecutionId('syntax_py'),
          projectId,
          language: 'python',
          files: checkFiles,
          entryFile: '__compilex_syntax_check__.py',
          stdin: '',
        });
        setCheckResult({
          ok: res.status === 'completed',
          summary:
            res.status === 'completed'
              ? `No syntax errors in ${activeFilePath}`
              : `Syntax error in ${activeFilePath}`,
          details: res.stderr || res.stdout || 'Check finished.',
          durationMs: res.durationMs,
        });
      } else {
        const runner = getBrowserRunner(language);
        const res = await runner.runBatch({
          executionId: generateExecutionId(`syntax_${language}`),
          projectId,
          language,
          files,
          entryFile: activeFilePath,
          stdin: '',
          compileOnly: true,
        });
        setCheckResult({
          ok: res.status === 'completed',
          summary:
            res.status === 'completed'
              ? `Compiled cleanly: ${activeFilePath}`
              : `Compilation diagnostics found in ${activeFilePath}`,
          details: res.compileOutput || res.stderr || res.stdout || 'Check finished.',
          durationMs: res.durationMs,
        });
      }
    } catch (err) {
      setCheckResult({
        ok: false,
        summary: 'Diagnostics check failed',
        details: err instanceof Error ? err.message : String(err),
        durationMs: 0,
      });
    } finally {
      setChecking(false);
    }
  };

  const stderrSegments = runState.segments
    .filter((s) => s.kind === 'stderr')
    .map((s) => s.text)
    .join('');

  return (
    <div className="cx-mobile-view">
      <div className="cx-mobile-view-header">
        <div className="cx-mobile-view-title">
          <Bug size={15} style={{ color: 'var(--accent)' }} />
          <span>Diagnostics &amp; Debug</span>
        </div>
        <button type="button" className="cx-btn" onClick={onBackToEditor}>
          <Code2 size={13} /> Editor
        </button>
      </div>

      <div className="cx-mobile-view-body">
        <div className="cx-mobile-card">
          <div className="cx-mobile-card-row">
            <span className="cx-mobile-muted">Active File</span>
            <code>{activeFilePath ?? 'No file selected'}</code>
          </div>
          <div className="cx-mobile-card-row">
            <span className="cx-mobile-muted">Language</span>
            <span style={{ textTransform: 'uppercase', fontWeight: 600 }}>{language}</span>
          </div>
          <div className="cx-mobile-card-row">
            <span className="cx-mobile-muted">Last Run Status</span>
            <span>{runState.status}</span>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="cx-btn cx-btn-primary"
              disabled={!activeFilePath || checking}
              onClick={() => void handleRunSyntaxCheck()}
            >
              <ShieldCheck size={14} />
              {checking ? 'Checking...' : 'Check Syntax & Compile'}
            </button>

            <button type="button" className="cx-btn" onClick={onOpenConsole}>
              <Play size={13} /> Open Console
            </button>
          </div>
        </div>

        {checkResult && (
          <div className="cx-mobile-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              {checkResult.ok ? (
                <CheckCircle2 size={16} style={{ color: 'var(--success)' }} />
              ) : (
                <XCircle size={16} style={{ color: 'var(--danger)' }} />
              )}
              <span>{checkResult.summary}</span>
            </div>
            <pre className="cx-tc-pre" style={{ marginTop: 6 }}>
              {checkResult.details}
            </pre>
            <div className="cx-mobile-muted" style={{ fontSize: 11 }}>
              Completed in {checkResult.durationMs} ms
            </div>
          </div>
        )}

        <div className="cx-mobile-card">
          <div style={{ fontWeight: 600, fontSize: 12.5 }}>Latest Console Diagnostics</div>
          <pre className="cx-tc-pre" style={{ marginTop: 6 }}>
            {stderrSegments.trim() || 'No compiler or runtime errors in the current Console session.'}
          </pre>
        </div>
      </div>
    </div>
  );
};
