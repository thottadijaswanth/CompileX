import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileSystemNode, LanguageId } from '../types/ide';
import {
  buildSourceSnapshot,
  getEntryFilePath,
} from '../services/executionClient';
import { getBrowserRunner } from '../runtime/runnerRegistry';
import type {
  BrowserExecStatus,
  BrowserInteractiveSession,
} from '../runtime/types';
import { createId } from '../utils/id';

export interface ConsoleSegment {
  id: string;
  kind: 'stdout' | 'stderr' | 'stdin' | 'system';
  text: string;
}

export interface InteractiveRunState {
  status: BrowserExecStatus;
  segments: ConsoleSegment[];
  durationMs: number | null;
  exitCode: number | null;
  errorMessage: string | null;
}

export function isExecutionActive(status: BrowserExecStatus): boolean {
  return (
    status === 'loading_runtime' ||
    status === 'compiling' ||
    status === 'running'
  );
}

export function useInteractiveRun() {
  const [runState, setRunState] = useState<InteractiveRunState>({
    status: 'idle',
    segments: [],
    durationMs: null,
    exitCode: null,
    errorMessage: null,
  });

  const sessionRef = useRef<BrowserInteractiveSession | null>(null);

  const appendSegment = useCallback((kind: ConsoleSegment['kind'], text: string) => {
    if (!text) return;
    setRunState((prev) => {
      const last = prev.segments[prev.segments.length - 1];
      if (last && last.kind === kind) {
        const updated = [...prev.segments];
        updated[updated.length - 1] = { ...last, text: last.text + text };
        return { ...prev, segments: updated };
      }
      return {
        ...prev,
        segments: [...prev.segments, { id: createId(), kind, text }],
      };
    });
  }, []);

  useEffect(() => {
    return () => {
      sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, []);

  const startRun = useCallback(
    (language: LanguageId, projectNodes: FileSystemNode[], activeFileId: string | null) => {
      const files = buildSourceSnapshot(projectNodes);
      if (files.length === 0) {
        setRunState({
          status: 'error',
          segments: [{ id: createId(), kind: 'system', text: 'No source files in project.\n' }],
          durationMs: null,
          exitCode: null,
          errorMessage: 'Add at least one source file before running.',
        });
        return;
      }

      sessionRef.current?.stop();
      sessionRef.current = null;

      setRunState({
        status: 'loading_runtime',
        segments: [],
        durationMs: null,
        exitCode: null,
        errorMessage: null,
      });

      const entryFile = getEntryFilePath(projectNodes, activeFileId, language);
      const runner = getBrowserRunner(language);

      const session = runner.startInteractive(
        {
          files,
          entryFile,
        },
        {
          onStatus: (status) => {
            setRunState((prev) => ({ ...prev, status }));
          },
          onStdout: (chunk) => {
            appendSegment('stdout', chunk);
          },
          onStderr: (chunk) => {
            appendSegment('stderr', chunk);
          },
          onExit: (res) => {
            if (sessionRef.current === session) {
              sessionRef.current = null;
            }
            if (res.truncated) {
              appendSegment('system', '\n[Output truncated: size limit exceeded]\n');
            }
            setRunState((prev) => ({
              ...prev,
              status: res.status,
              exitCode: res.exitCode,
              durationMs: res.durationMs,
            }));
          },
        },
      );

      sessionRef.current = session;
    },
    [appendSegment],
  );

  const sendInput = useCallback(
    (line: string) => {
      const session = sessionRef.current;
      if (!session) return;
      const payload = `${line}\n`;
      appendSegment('stdin', payload);
      session.writeStdin(payload);
    },
    [appendSegment],
  );

  const stopRun = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
  }, []);

  const clearConsole = useCallback(() => {
    setRunState((prev) => ({
      ...prev,
      segments: [],
      durationMs: isExecutionActive(prev.status) ? prev.durationMs : null,
      exitCode: isExecutionActive(prev.status) ? prev.exitCode : null,
      errorMessage: null,
      status: isExecutionActive(prev.status) ? prev.status : 'idle',
    }));
  }, []);

  return {
    runState,
    startRun,
    sendInput,
    stopRun,
    clearConsole,
  };
}
