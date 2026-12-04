import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Trash2 } from 'lucide-react';
import {
  isExecutionActive,
  type InteractiveRunState,
} from '../../hooks/useInteractiveRun';
import type { BrowserExecStatus } from '../../runtime/types';

interface InteractiveConsoleProps {
  runState: InteractiveRunState;
  canRun: boolean;
  focusNonce?: number;
  onRun: () => void;
  onStop: () => void;
  onClear: () => void;
  onSendInput: (line: string) => void;
}

const STATUS_LABELS: Record<BrowserExecStatus, string> = {
  idle: 'Ready',
  loading_runtime: 'Loading runtime...',
  compiling: 'Compiling...',
  running: 'Running',
  completed: 'Completed',
  compilation_error: 'Compilation Error',
  runtime_error: 'Runtime Error',
  timeout: 'Time Limit Exceeded',
  stopped: 'Stopped',
  output_limit_exceeded: 'Output Limit Exceeded',
  unsupported: 'Unsupported',
  error: 'Error',
};

export const InteractiveConsole: React.FC<InteractiveConsoleProps> = ({
  runState,
  canRun,
  focusNonce = 0,
  onRun,
  onStop,
  onClear,
  onSendInput,
}) => {
  const [inputLine, setInputLine] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const runBtnRef = useRef<HTMLButtonElement | null>(null);

  const active = isExecutionActive(runState.status);
  const canType = runState.status === 'running';

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [runState.segments, runState.status]);

  useEffect(() => {
    if (canType) {
      inputRef.current?.focus();
    }
  }, [canType]);

  useEffect(() => {
    if (focusNonce <= 0) return;
    if (canType) {
      inputRef.current?.focus();
    } else {
      runBtnRef.current?.focus();
    }
  }, [focusNonce, canType]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canType) return;
    onSendInput(inputLine);
    setInputLine('');
  };

  const statusTone =
    runState.status === 'completed'
      ? 'var(--success)'
      : isExecutionActive(runState.status)
        ? 'var(--accent)'
        : runState.status === 'idle'
          ? 'var(--text-secondary)'
          : 'var(--danger)';

  return (
    <div className="cx-console">
      <div className="cx-console-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            className="cx-status-pill"
            data-testid="console-status"
            style={{ color: statusTone }}
          >
            {STATUS_LABELS[runState.status]}
          </span>
          {runState.durationMs !== null && (
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {runState.durationMs} ms
              {runState.exitCode !== null ? ` · exit ${runState.exitCode}` : ''}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {active ? (
            <button type="button" className="cx-btn cx-btn-danger" onClick={onStop}>
              <Square size={12} /> Stop
            </button>
          ) : (
            <button
              ref={runBtnRef}
              type="button"
              className="cx-btn cx-btn-primary"
              disabled={!canRun}
              onClick={onRun}
            >
              <Play size={12} /> Run
            </button>
          )}
          <button
            type="button"
            className="cx-btn"
            onClick={() => {
              setInputLine('');
              onClear();
            }}
            disabled={runState.segments.length === 0 && !runState.errorMessage}
          >
            <Trash2 size={12} /> Clear
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="cx-console-surface"
        onClick={() => {
          if (canType) inputRef.current?.focus();
        }}
      >
        {runState.segments.length === 0 && !active ? (
          <div style={{ color: 'var(--text-muted)' }}>
            Click <strong>Run</strong> to execute your project in an isolated browser Web Worker.
            Program output and interactive input appear here together.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="cx-console-stream">
            {runState.segments.map((seg) => (
              <span key={seg.id} className={`cx-console-seg-${seg.kind}`}>
                {seg.text}
              </span>
            ))}

            {canType && (
              <input
                ref={inputRef}
                type="text"
                className="cx-console-inline-input"
                aria-label="Program standard input"
                placeholder="Type input and press Enter..."
                value={inputLine}
                onChange={(e) => setInputLine(e.target.value)}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            )}
          </form>
        )}
      </div>
    </div>
  );
};
