import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileSystemNode, LanguageId } from '../types/ide';
import {
  buildSourceSnapshot,
  computeSourceVersion,
  generateExecutionId,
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
  executionId?: string | null;
  projectId?: string | null;
  entryFile?: string | null;
  sourceVersion?: string | null;
  status: BrowserExecStatus;
  segments: ConsoleSegment[];
  durationMs: number | null;
  exitCode: number | null;
  errorMessage: string | null;
}

const EMPTY_RUN_STATE: InteractiveRunState = {
  executionId: null,
  projectId: null,
  entryFile: null,
  sourceVersion: null,
  status: 'idle',
  segments: [],
  durationMs: null,
  exitCode: null,
  errorMessage: null,
};

export function isExecutionActive(status: BrowserExecStatus): boolean {
  return (
    status === 'loading_runtime' ||
    status === 'compiling' ||
    status === 'running'
  );
}

export function useInteractiveRun(projectId: string | null = 'default') {
  const effectiveProjectId = projectId ?? 'default';
  const [runState, setRunState] = useState<InteractiveRunState>({
    ...EMPTY_RUN_STATE,
    projectId: effectiveProjectId,
  });

  const sessionRef = useRef<BrowserInteractiveSession | null>(null);
  const activeExecutionIdRef = useRef<string | null>(null);
  const activeProjectIdRef = useRef<string>(effectiveProjectId);
  const runStateByProjectRef = useRef<Map<string, InteractiveRunState>>(new Map());
  const currentRunStateRef = useRef<InteractiveRunState>(runState);
  currentRunStateRef.current = runState;

  const appendSegmentForExecution = useCallback(
    (executionId: string, kind: ConsoleSegment['kind'], text: string) => {
      if (!text || activeExecutionIdRef.current !== executionId) return;
      setRunState((prev) => {
        if (prev.executionId && prev.executionId !== executionId) {
          return prev;
        }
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
    },
    [],
  );

  // Isolate and preserve console state per project; always terminate active runs on switch
  useEffect(() => {
    const prevProjectId = activeProjectIdRef.current;
    if (prevProjectId !== effectiveProjectId) {
      const prevState = currentRunStateRef.current;
      activeExecutionIdRef.current = null;
      if (sessionRef.current) {
        sessionRef.current.stop();
        sessionRef.current = null;
      }
      runStateByProjectRef.current.set(
        prevProjectId,
        isExecutionActive(prevState.status)
          ? { ...prevState, status: 'stopped' }
          : prevState,
      );

      activeProjectIdRef.current = effectiveProjectId;
      const restored = runStateByProjectRef.current.get(effectiveProjectId) ?? {
        ...EMPTY_RUN_STATE,
        projectId: effectiveProjectId,
      };
      setRunState(restored);
    }
  }, [effectiveProjectId]);

  useEffect(() => {
    return () => {
      activeExecutionIdRef.current = null;
      sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, []);

  const startRun = useCallback(
    (language: LanguageId, projectNodes: FileSystemNode[], activeFileId: string | null) => {
      const targetProjectId = activeProjectIdRef.current;
      const files = buildSourceSnapshot(projectNodes);
      if (files.length === 0) {
        activeExecutionIdRef.current = null;
        sessionRef.current?.stop();
        sessionRef.current = null;
        setRunState({
          executionId: null,
          projectId: targetProjectId,
          entryFile: null,
          sourceVersion: null,
          status: 'error',
          segments: [{ id: createId(), kind: 'system', text: 'No source files in project.\n' }],
          durationMs: null,
          exitCode: null,
          errorMessage: 'Add at least one source file before running.',
        });
        return;
      }

      // Invalidate any previous session BEFORE stopping it so late callbacks are ignored
      const previousSession = sessionRef.current;
      const executionId = generateExecutionId(language);
      activeExecutionIdRef.current = executionId;
      sessionRef.current = null;
      previousSession?.stop();

      const entryFile = getEntryFilePath(projectNodes, activeFileId, language);
      const sourceVersion = computeSourceVersion(files, entryFile);

      setRunState({
        executionId,
        projectId: targetProjectId,
        entryFile: entryFile ?? null,
        sourceVersion,
        status: 'loading_runtime',
        segments: [],
        durationMs: null,
        exitCode: null,
        errorMessage: null,
      });

      const runner = getBrowserRunner(language);

      const session = runner.startInteractive(
        {
          executionId,
          projectId: targetProjectId,
          files,
          entryFile,
        },
        {
          onStatus: (cbExecId, status) => {
            if (activeExecutionIdRef.current !== cbExecId) return;
            setRunState((prev) =>
              prev.executionId === cbExecId ? { ...prev, status } : prev,
            );
          },
          onStdout: (cbExecId, chunk) => {
            appendSegmentForExecution(cbExecId, 'stdout', chunk);
          },
          onStderr: (cbExecId, chunk) => {
            appendSegmentForExecution(cbExecId, 'stderr', chunk);
          },
          onExit: (res) => {
            if (activeExecutionIdRef.current !== res.executionId) return;
            if (sessionRef.current?.executionId === res.executionId) {
              sessionRef.current = null;
            }
            if (res.truncated) {
              appendSegmentForExecution(
                res.executionId,
                'system',
                '\n[Output truncated: size limit exceeded]\n',
              );
            }
            setRunState((prev) =>
              prev.executionId === res.executionId
                ? {
                    ...prev,
                    status: res.status,
                    exitCode: res.exitCode,
                    durationMs: res.durationMs,
                  }
                : prev,
            );
          },
        },
      );

      if (activeExecutionIdRef.current === executionId) {
        sessionRef.current = session;
      } else {
        session.stop();
      }
    },
    [appendSegmentForExecution],
  );

  const sendInput = useCallback(
    (line: string) => {
      const session = sessionRef.current;
      const executionId = activeExecutionIdRef.current;
      if (!session || !executionId || session.executionId !== executionId) return;
      const payload = `${line}\n`;
      appendSegmentForExecution(executionId, 'stdin', payload);
      session.writeStdin(payload);
    },
    [appendSegmentForExecution],
  );

  const stopRun = useCallback(() => {
    const executionId = activeExecutionIdRef.current;
    const session = sessionRef.current;
    if (!session || !executionId) return;
    sessionRef.current = null;
    session.stop();
    activeExecutionIdRef.current = null;
    setRunState((prev) =>
      prev.executionId === executionId && isExecutionActive(prev.status)
        ? { ...prev, status: 'stopped' }
        : prev,
    );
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
