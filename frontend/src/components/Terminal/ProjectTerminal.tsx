import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { RotateCcw, Square } from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import { CompileXDatabase, db } from '../../database/db';
import { executeVirtualTerminalCommand } from '../../runtime/virtualTerminal';
import { getBrowserRunner } from '../../runtime/runnerRegistry';
import { generateExecutionId } from '../../runtime/executionContext';
import type {
  BrowserExecStatus,
  BrowserInteractiveSession,
} from '../../runtime/types';
import { getNodePath } from '../../utils/fileTree';

const MAX_HISTORY_ITEMS = 200;
const MAX_TRANSCRIPT_CHARS = 80000;

interface ProjectTerminalProps {
  database?: CompileXDatabase;
  isVisible?: boolean;
}

interface ProjectTerminalBuffer {
  transcript: string;
  fallbackLines: string[];
  cwd: string;
  history: string[];
}

export const ProjectTerminal: React.FC<ProjectTerminalProps> = ({
  database = db,
  isVisible = true,
}) => {
  const {
    activeProject,
    activeProjectNodes,
    createNode,
    deleteNode,
  } = useWorkspace();

  const [cwd, setCwd] = useState('');
  const [fallbackCommand, setFallbackCommand] = useState('');
  const [fallbackLines, setFallbackLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [runningStatus, setRunningStatus] = useState<BrowserExecStatus>('idle');
  const [runningLabel, setRunningLabel] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const inputBufferRef = useRef('');
  const stdinBufferRef = useRef('');
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef(-1);

  const cwdRef = useRef('');
  cwdRef.current = cwd;

  const activeProjectId = activeProject?.id ?? null;
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  const activeProjectNameRef = useRef<string>(activeProject?.name ?? 'Workspace');
  activeProjectNameRef.current = activeProject?.name ?? 'Workspace';

  const activeProjectNodesRef = useRef(activeProjectNodes);
  activeProjectNodesRef.current = activeProjectNodes;

  const projectBuffersRef = useRef<Map<string, ProjectTerminalBuffer>>(new Map());
  const activeSessionRef = useRef<BrowserInteractiveSession | null>(null);
  const activeExecIdRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  busyRef.current = busy;

  const persistSessionMeta = useCallback(
    (projectId: string, nextCwd: string, nextHistory: string[]) => {
      if (!projectId) return;
      void database.terminalSessions
        .put({
          projectId,
          cwd: nextCwd,
          history: nextHistory.slice(-MAX_HISTORY_ITEMS),
          updatedAt: Date.now(),
        })
        .catch(() => {
          // Non-fatal if isolated test database doesn't have store open
        });
    },
    [database],
  );

  const appendTranscript = useCallback((projectId: string | null, chunk: string) => {
    if (!projectId || !chunk) return;
    const prev = projectBuffersRef.current.get(projectId) ?? {
      transcript: '',
      fallbackLines: [],
      cwd: cwdRef.current,
      history: historyRef.current,
    };
    let nextTranscript = prev.transcript + chunk;
    if (nextTranscript.length > MAX_TRANSCRIPT_CHARS) {
      nextTranscript = nextTranscript.slice(nextTranscript.length - MAX_TRANSCRIPT_CHARS);
    }
    projectBuffersRef.current.set(projectId, {
      ...prev,
      transcript: nextTranscript,
    });
  }, []);

  const writeRaw = useCallback(
    (text: string, targetProjectId: string | null = activeProjectIdRef.current) => {
      const normalized = text.replace(/\r?\n/g, '\r\n');
      appendTranscript(targetProjectId, normalized);
      if (targetProjectId === activeProjectIdRef.current) {
        termRef.current?.write(normalized);
      }
    },
    [appendTranscript],
  );

  const pushFallbackLine = useCallback(
    (line: string, targetProjectId: string | null = activeProjectIdRef.current) => {
      if (!line) return;
      if (targetProjectId) {
        const prev = projectBuffersRef.current.get(targetProjectId) ?? {
          transcript: '',
          fallbackLines: [],
          cwd: cwdRef.current,
          history: historyRef.current,
        };
        const updatedFallback = [...prev.fallbackLines, line].slice(-200);
        projectBuffersRef.current.set(targetProjectId, {
          ...prev,
          fallbackLines: updatedFallback,
        });
      }
      if (targetProjectId === activeProjectIdRef.current) {
        setFallbackLines((prev) => [...prev, line].slice(-200));
      }
    },
    [],
  );

  const writePrompt = useCallback(
    (targetCwd: string, targetProjectId: string | null = activeProjectIdRef.current) => {
      const displayPath = targetCwd ? `/${targetCwd}` : '/';
      const promptText = `\r\n\x1b[36mcompilex\x1b[0m:\x1b[33m${displayPath}\x1b[0m$ `;
      appendTranscript(targetProjectId, promptText);
      if (targetProjectId === activeProjectIdRef.current) {
        termRef.current?.write(promptText);
      }
    },
    [appendTranscript],
  );

  const stopActiveExecution = useCallback(
    (printCancelNotice = true) => {
      const session = activeSessionRef.current;
      const execId = activeExecIdRef.current;
      if (!session || !execId) return;
      activeExecIdRef.current = null;
      activeSessionRef.current = null;
      session.stop();
      stdinBufferRef.current = '';
      setBusy(false);
      setRunningStatus('stopped');
      setRunningLabel(null);
      if (printCancelNotice) {
        writeRaw('^C\n');
        writePrompt(cwdRef.current);
      }
    },
    [writePrompt, writeRaw],
  );

  // Switch active project session cleanly while isolating & persisting per-project state
  useEffect(() => {
    const prevProjectId = activeProjectIdRef.current;
    if (prevProjectId && prevProjectId !== activeProjectId) {
      if (activeSessionRef.current) {
        activeExecIdRef.current = null;
        activeSessionRef.current.stop();
        activeSessionRef.current = null;
      }
      const prevBuf = projectBuffersRef.current.get(prevProjectId) ?? {
        transcript: '',
        fallbackLines: [],
        cwd: '',
        history: [],
      };
      projectBuffersRef.current.set(prevProjectId, {
        ...prevBuf,
        cwd: cwdRef.current,
        history: [...historyRef.current],
      });
    }

    activeProjectIdRef.current = activeProjectId;
    activeExecIdRef.current = null;
    inputBufferRef.current = '';
    stdinBufferRef.current = '';
    setBusy(false);
    setRunningStatus('idle');
    setRunningLabel(null);

    if (!activeProjectId || !activeProject) {
      setCwd('');
      cwdRef.current = '';
      historyRef.current = [];
      historyIdxRef.current = -1;
      setFallbackLines([]);
      termRef.current?.reset();
      return;
    }

    const sessionLoadToken = `${activeProjectId}:${Date.now()}:${Math.random()}`;
    let cancelled = false;

    const existingBuffer = projectBuffersRef.current.get(activeProjectId);
    if (existingBuffer) {
      setCwd(existingBuffer.cwd);
      cwdRef.current = existingBuffer.cwd;
      historyRef.current = [...existingBuffer.history];
      historyIdxRef.current = existingBuffer.history.length;
      setFallbackLines(existingBuffer.fallbackLines);
      if (termRef.current) {
        termRef.current.reset();
        termRef.current.write(existingBuffer.transcript);
      }
      return;
    }

    // First time opening this project in this mount: hydrate cwd & history from IndexedDB
    void database.terminalSessions
      .get(activeProjectId)
      .catch(() => undefined)
      .then((saved) => {
        if (
          cancelled ||
          activeProjectIdRef.current !== activeProjectId ||
          projectBuffersRef.current.has(activeProjectId)
        ) {
          return;
        }
        void sessionLoadToken;
        const restoredCwd = saved?.cwd ?? '';
        const restoredHistory = Array.isArray(saved?.history) ? saved.history : [];
        setCwd(restoredCwd);
        cwdRef.current = restoredCwd;
        historyRef.current = [...restoredHistory];
        historyIdxRef.current = restoredHistory.length;
        setFallbackLines([]);

        const banner =
          `CompileX Restricted Workspace Terminal — Project: ${activeProjectNameRef.current}\n` +
          `Type "help" for supported commands (no arbitrary host shell access).\n`;
        const displayPath = restoredCwd ? `/${restoredCwd}` : '/';
        const initialPrompt = `\r\n\x1b[36mcompilex\x1b[0m:\x1b[33m${displayPath}\x1b[0m$ `;
        const fullBanner = banner.replace(/\n/g, '\r\n') + initialPrompt;

        projectBuffersRef.current.set(activeProjectId, {
          transcript: fullBanner,
          fallbackLines: [],
          cwd: restoredCwd,
          history: [...restoredHistory],
        });

        if (termRef.current) {
          termRef.current.reset();
          termRef.current.write(fullBanner);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeProjectId, database]);

  const sendLiveStdinLine = useCallback(
    (line: string) => {
      const session = activeSessionRef.current;
      const execId = activeExecIdRef.current;
      if (!session || !execId || session.executionId !== execId) return;
      const payload = `${line}\n`;
      pushFallbackLine(line);
      appendTranscript(activeProjectIdRef.current, `${line}\r\n`);
      session.writeStdin(payload);
    },
    [appendTranscript, pushFallbackLine],
  );

  const runCommand = useCallback(
    async (raw: string) => {
      if (!activeProject) return;
      const targetProjectId = activeProject.id;
      const trimmed = raw.trim();
      const currentCwd = cwdRef.current;

      pushFallbackLine(`$ ${raw}`, targetProjectId);

      if (!trimmed) {
        writePrompt(currentCwd, targetProjectId);
        return;
      }

      const nextHistory = [...historyRef.current, raw].slice(-MAX_HISTORY_ITEMS);
      historyRef.current = nextHistory;
      historyIdxRef.current = nextHistory.length;

      setBusy(true);
      try {
        const res = await executeVirtualTerminalCommand(trimmed, currentCwd, {
          projectId: targetProjectId,
          nodes: activeProjectNodesRef.current,
          createNode,
          deleteNode,
        });

        if (activeProjectIdRef.current !== targetProjectId) {
          return;
        }

        if (res.clear) {
          termRef.current?.clear();
          setFallbackLines([]);
          projectBuffersRef.current.set(targetProjectId, {
            transcript: '',
            fallbackLines: [],
            cwd: res.cwd,
            history: nextHistory,
          });
        }

        setCwd(res.cwd);
        cwdRef.current = res.cwd;
        persistSessionMeta(targetProjectId, res.cwd, nextHistory);

        const prevBuf = projectBuffersRef.current.get(targetProjectId);
        if (prevBuf) {
          projectBuffersRef.current.set(targetProjectId, {
            ...prevBuf,
            cwd: res.cwd,
            history: nextHistory,
          });
        }

        if (res.stdout) {
          writeRaw(res.stdout, targetProjectId);
          pushFallbackLine(res.stdout.trimEnd(), targetProjectId);
        }
        if (res.stderr) {
          writeRaw(`\x1b[31m${res.stderr}\x1b[0m`, targetProjectId);
          pushFallbackLine(res.stderr.trimEnd(), targetProjectId);
        }

        if (res.interactiveRun) {
          const { language, entryFile, label } = res.interactiveRun;
          const latestFiles = activeProjectNodesRef.current
            .filter((n) => n.type === 'file')
            .map((file) => ({
              path: getNodePath(activeProjectNodesRef.current, file.id) || file.name,
              content: file.content ?? '',
            }));

          const executionId = generateExecutionId(`term_${language}`);
          activeExecIdRef.current = executionId;
          stdinBufferRef.current = '';
          setRunningStatus('loading_runtime');
          setRunningLabel(label);

          const runner = getBrowserRunner(language);
          const session = runner.startInteractive(
            {
              executionId,
              projectId: targetProjectId,
              files: latestFiles,
              entryFile,
            },
            {
              onStatus: (cbExecId, status) => {
                if (
                  activeExecIdRef.current !== cbExecId ||
                  activeProjectIdRef.current !== targetProjectId
                ) {
                  return;
                }
                setRunningStatus(status);
              },
              onStdout: (cbExecId, chunk) => {
                if (
                  activeExecIdRef.current !== cbExecId ||
                  activeProjectIdRef.current !== targetProjectId
                ) {
                  return;
                }
                writeRaw(chunk, targetProjectId);
                pushFallbackLine(chunk.trimEnd(), targetProjectId);
              },
              onStderr: (cbExecId, chunk) => {
                if (
                  activeExecIdRef.current !== cbExecId ||
                  activeProjectIdRef.current !== targetProjectId
                ) {
                  return;
                }
                writeRaw(`\x1b[31m${chunk}\x1b[0m`, targetProjectId);
                pushFallbackLine(chunk.trimEnd(), targetProjectId);
              },
              onWaitingForInput: (cbExecId) => {
                if (activeExecIdRef.current !== cbExecId) return;
                termRef.current?.focus();
              },
              onExit: (exitRes) => {
                if (activeExecIdRef.current !== exitRes.executionId) return;
                activeExecIdRef.current = null;
                if (activeSessionRef.current?.executionId === exitRes.executionId) {
                  activeSessionRef.current = null;
                }
                if (exitRes.truncated) {
                  writeRaw('\n[Output truncated: size limit exceeded]\n', targetProjectId);
                }
                setBusy(false);
                setRunningStatus(exitRes.status);
                setRunningLabel(null);
                writePrompt(cwdRef.current, targetProjectId);
              },
            },
          );

          if (activeExecIdRef.current === executionId) {
            activeSessionRef.current = session;
          } else {
            session.stop();
          }
          return;
        }

        setBusy(false);
        writePrompt(res.cwd, targetProjectId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (activeProjectIdRef.current === targetProjectId) {
          writeRaw(`\x1b[31m${msg}\n\x1b[0m`, targetProjectId);
          pushFallbackLine(msg, targetProjectId);
          setBusy(false);
          writePrompt(cwdRef.current, targetProjectId);
        }
      }
    },
    [
      activeProject,
      createNode,
      deleteNode,
      persistSessionMeta,
      pushFallbackLine,
      writePrompt,
      writeRaw,
    ],
  );

  const runCommandRef = useRef(runCommand);
  runCommandRef.current = runCommand;
  const stopActiveRef = useRef(stopActiveExecution);
  stopActiveRef.current = stopActiveExecution;
  const sendLiveStdinRef = useRef(sendLiveStdinLine);
  sendLiveStdinRef.current = sendLiveStdinLine;

  // Initialize xterm.js once for the lifetime of ProjectTerminal
  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    let term: Terminal | null = null;
    let fitAddon: FitAddon | null = null;
    let resizeObs: ResizeObserver | null = null;

    try {
      term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: 'var(--font-mono)',
        theme: {
          background: '#0d1117',
          foreground: '#e2e8f0',
          cursor: '#22d3ee',
        },
        rows: 10,
      });

      fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(host);
      try {
        fitAddon.fit();
      } catch {
        // Ignore fit failure before layout completes
      }

      termRef.current = term;
      fitAddonRef.current = fitAddon;

      const existing = activeProjectIdRef.current
        ? projectBuffersRef.current.get(activeProjectIdRef.current)
        : undefined;
      if (existing?.transcript) {
        term.write(existing.transcript);
      }

      term.onData((data) => {
        // Interactive stdin handling while a user program is executing
        if (activeSessionRef.current && activeExecIdRef.current) {
          if (data === '\x03') {
            stopActiveRef.current(true);
            return;
          }
          if (data === '\r') {
            term?.write('\r\n');
            const line = stdinBufferRef.current;
            stdinBufferRef.current = '';
            sendLiveStdinRef.current(line);
            return;
          }
          if (data === '\x7f') {
            if (stdinBufferRef.current.length > 0) {
              stdinBufferRef.current = stdinBufferRef.current.slice(0, -1);
              term?.write('\b \b');
            }
            return;
          }
          if (data >= ' ' || data === '\t') {
            stdinBufferRef.current += data;
            term?.write(data);
          }
          return;
        }

        if (busyRef.current) return;

        if (data === '\r') {
          const line = inputBufferRef.current;
          inputBufferRef.current = '';
          term?.write('\r\n');
          void runCommandRef.current(line);
          return;
        }

        if (data === '\x7f') {
          if (inputBufferRef.current.length > 0) {
            inputBufferRef.current = inputBufferRef.current.slice(0, -1);
            term?.write('\b \b');
          }
          return;
        }

        if (data === '\x1b[A') {
          if (historyRef.current.length > 0 && historyIdxRef.current > 0) {
            historyIdxRef.current -= 1;
            const prev = historyRef.current[historyIdxRef.current] ?? '';
            while (inputBufferRef.current.length > 0) {
              term?.write('\b \b');
              inputBufferRef.current = inputBufferRef.current.slice(0, -1);
            }
            inputBufferRef.current = prev;
            term?.write(prev);
          }
          return;
        }

        if (data === '\x1b[B') {
          if (historyIdxRef.current < historyRef.current.length - 1) {
            historyIdxRef.current += 1;
            const next = historyRef.current[historyIdxRef.current] ?? '';
            while (inputBufferRef.current.length > 0) {
              term?.write('\b \b');
              inputBufferRef.current = inputBufferRef.current.slice(0, -1);
            }
            inputBufferRef.current = next;
            term?.write(next);
          } else {
            historyIdxRef.current = historyRef.current.length;
            while (inputBufferRef.current.length > 0) {
              term?.write('\b \b');
              inputBufferRef.current = inputBufferRef.current.slice(0, -1);
            }
          }
          return;
        }

        if (data >= ' ') {
          inputBufferRef.current += data;
          term?.write(data);
        }
      });

      if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(() => {
          try {
            fitAddon?.fit();
          } catch {
            // Ignore zero-size container fit error
          }
        });
        resizeObs.observe(host);
      }
    } catch {
      // jsdom test environment fallback without HTMLCanvas
    }

    return () => {
      resizeObs?.disconnect();
      term?.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
  }, []);

  // Re-fit xterm whenever Terminal tab becomes visible again
  useEffect(() => {
    if (!isVisible) return;
    const raf = window.requestAnimationFrame(() => {
      try {
        fitAddonRef.current?.fit();
      } catch {
        // Ignore fit error when container has zero size
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isVisible]);

  // Stop active terminal child run when unmounting app entirely
  useEffect(() => {
    return () => {
      activeExecIdRef.current = null;
      activeSessionRef.current?.stop();
      activeSessionRef.current = null;
    };
  }, []);

  const handleReset = () => {
    stopActiveExecution(false);
    setCwd('');
    cwdRef.current = '';
    setFallbackLines([]);
    if (activeProjectId) {
      persistSessionMeta(activeProjectId, '', historyRef.current);
    }
    termRef.current?.reset();
    if (activeProject) {
      const text = `Reset virtual terminal (${activeProject.name})\n`;
      if (activeProjectId) {
        projectBuffersRef.current.set(activeProjectId, {
          transcript: text.replace(/\n/g, '\r\n'),
          fallbackLines: [],
          cwd: '',
          history: historyRef.current,
        });
      }
      writeRaw(text);
      writePrompt('');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-surface)',
          fontSize: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span data-testid="terminal-cwd" style={{ color: 'var(--text-secondary)' }}>
            cwd: {cwd ? `/${cwd}` : '/'}
          </span>
          {runningLabel && (
            <span
              data-testid="terminal-running-indicator"
              style={{ color: 'var(--accent)', fontWeight: 500 }}
            >
              {runningStatus === 'compiling'
                ? `compiling ${runningLabel}`
                : runningStatus === 'loading_runtime'
                  ? `loading runtime (${runningLabel})`
                  : `running ${runningLabel}`}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {activeSessionRef.current && (
            <button
              type="button"
              className="cx-btn"
              onClick={() => stopActiveExecution(true)}
              aria-label="Stop terminal process"
            >
              <Square size={11} /> Stop
            </button>
          )}
          <button type="button" className="cx-btn" onClick={handleReset}>
            <RotateCcw size={12} /> Reset
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        style={{
          flex: 1,
          minHeight: 0,
          background: '#0d1117',
          padding: '4px 6px',
          overflow: 'hidden',
        }}
      />

      <div className="sr-only" aria-live="polite" data-testid="terminal-accessible-log">
        {fallbackLines.map((line, i) => (
          <div key={`${i}-${line}`}>{line}</div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const line = fallbackCommand;
          setFallbackCommand('');
          if (activeSessionRef.current && activeExecIdRef.current) {
            writeRaw(`${line}\n`);
            sendLiveStdinLine(line);
            return;
          }
          if (!line.trim()) return;
          void runCommand(line);
        }}
        style={{
          display: 'flex',
          gap: 6,
          padding: '5px 8px',
          borderTop: '1px solid var(--border-subtle)',
          background: 'var(--bg-surface)',
        }}
      >
        <input
          type="text"
          className="cx-input"
          value={fallbackCommand}
          onChange={(e) => setFallbackCommand(e.target.value)}
          placeholder={
            activeSessionRef.current
              ? 'Program is running — type stdin line and press Enter...'
              : 'Command input (e.g. ls, cd folder, javac file.java, java Main, python main.py)'
          }
          aria-label="Restricted terminal command input"
          style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
        />
        <button
          type="submit"
          className="cx-btn"
          disabled={(!activeSessionRef.current && busy) || !activeProject}
        >
          {activeSessionRef.current ? 'Send' : 'Exec'}
        </button>
      </form>
    </div>
  );
};
