import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Folder, RotateCcw, Square, Trash2 } from 'lucide-react';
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
  const [fallbackLines, setFallbackLines] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [runningStatus, setRunningStatus] = useState<BrowserExecStatus>('idle');
  const [runningLabel, setRunningLabel] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);

  const inputBufferRef = useRef('');
  const draftLineRef = useRef('');
  const stdinBufferRef = useRef('');
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef(0);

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

  const formatPromptString = (targetCwd: string): string => {
    const displayPath = targetCwd ? `/${targetCwd}` : '/';
    return `\x1b[36mcompilex\x1b[0m:\x1b[33m${displayPath}\x1b[0m$ `;
  };

  const writePrompt = useCallback(
    (
      targetCwd: string,
      targetProjectId: string | null = activeProjectIdRef.current,
      leadingNewline = true,
    ) => {
      const promptText = `${leadingNewline ? '\r\n' : ''}${formatPromptString(targetCwd)}`;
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
    draftLineRef.current = '';
    stdinBufferRef.current = '';
    setBusy(false);
    setRunningStatus('idle');
    setRunningLabel(null);

    if (!activeProjectId || !activeProject) {
      setCwd('');
      cwdRef.current = '';
      historyRef.current = [];
      historyIdxRef.current = 0;
      setFallbackLines([]);
      termRef.current?.reset();
      return;
    }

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
        const restoredCwd = saved?.cwd ?? '';
        const restoredHistory = Array.isArray(saved?.history) ? saved.history : [];
        setCwd(restoredCwd);
        cwdRef.current = restoredCwd;
        historyRef.current = [...restoredHistory];
        historyIdxRef.current = restoredHistory.length;
        setFallbackLines([]);

        const banner =
          `\x1b[90mCompileX Workspace Terminal — ${activeProjectNameRef.current}\x1b[0m\r\n` +
          `\x1b[90mType "help" for available commands.\x1b[0m\r\n`;
        const fullBanner = `${banner}${formatPromptString(restoredCwd)}`;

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
      if (trimmed) {
        appendTranscript(targetProjectId, `${raw}\r\n`);
      }

      if (!trimmed) {
        writePrompt(currentCwd, targetProjectId);
        return;
      }

      const nextHistory = [...historyRef.current, raw].slice(-MAX_HISTORY_ITEMS);
      historyRef.current = nextHistory;
      historyIdxRef.current = nextHistory.length;
      draftLineRef.current = '';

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
          setCwd(res.cwd);
          cwdRef.current = res.cwd;
          persistSessionMeta(targetProjectId, res.cwd, nextHistory);
          setBusy(false);
          writePrompt(res.cwd, targetProjectId, false);
          return;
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
          writeRaw(`\x1b[91m${res.stderr}\x1b[0m`, targetProjectId);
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
                writeRaw(`\x1b[91m${chunk}\x1b[0m`, targetProjectId);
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
                  writeRaw('\x1b[33m\n[Output truncated: size limit exceeded]\n\x1b[0m', targetProjectId);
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
          writeRaw(`\x1b[91m${msg}\n\x1b[0m`, targetProjectId);
          pushFallbackLine(msg, targetProjectId);
          setBusy(false);
          writePrompt(cwdRef.current, targetProjectId);
        }
      }
    },
    [
      activeProject,
      appendTranscript,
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

  const replaceIdleInputBuffer = (term: Terminal | null, nextText: string) => {
    while (inputBufferRef.current.length > 0) {
      term?.write('\b \b');
      inputBufferRef.current = inputBufferRef.current.slice(0, -1);
    }
    inputBufferRef.current = nextText;
    if (nextText) {
      term?.write(nextText);
    }
  };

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
        cursorStyle: 'bar',
        fontSize: 13,
        lineHeight: 1.45,
        scrollback: 2000,
        convertEol: false,
        fontFamily: 'var(--font-mono)',
        theme: {
          background: '#0d1117',
          foreground: '#e2e8f0',
          cursor: '#38bdf8',
          selectionBackground: 'rgba(56, 189, 248, 0.25)',
          black: '#1e293b',
          red: '#f87171',
          green: '#4ade80',
          yellow: '#fbbf24',
          blue: '#60a5fa',
          magenta: '#c084fc',
          cyan: '#38bdf8',
          white: '#f1f5f9',
          brightBlack: '#64748b',
          brightRed: '#fca5a5',
          brightGreen: '#86efac',
          brightYellow: '#fde047',
          brightBlue: '#93c5fd',
          brightMagenta: '#d8b4fe',
          brightCyan: '#67e8f9',
          brightWhite: '#ffffff',
        },
        rows: 11,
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
        // Handle escape sequences cleanly first
        if (data === '\x1b[A') {
          if (activeSessionRef.current || busyRef.current) return;
          if (historyRef.current.length > 0 && historyIdxRef.current > 0) {
            if (historyIdxRef.current === historyRef.current.length) {
              draftLineRef.current = inputBufferRef.current;
            }
            historyIdxRef.current -= 1;
            const prev = historyRef.current[historyIdxRef.current] ?? '';
            replaceIdleInputBuffer(term, prev);
          }
          return;
        }

        if (data === '\x1b[B') {
          if (activeSessionRef.current || busyRef.current) return;
          if (historyIdxRef.current < historyRef.current.length - 1) {
            historyIdxRef.current += 1;
            const next = historyRef.current[historyIdxRef.current] ?? '';
            replaceIdleInputBuffer(term, next);
          } else if (historyIdxRef.current === historyRef.current.length - 1) {
            historyIdxRef.current = historyRef.current.length;
            replaceIdleInputBuffer(term, draftLineRef.current);
          }
          return;
        }

        // Ignore unhandled ANSI control sequences (Left/Right/Home/etc.)
        if (data.startsWith('\x1b')) {
          return;
        }

        // Character/paste stream processing (supports pasted text and multi-char chunks)
        for (let i = 0; i < data.length; i += 1) {
          const ch = data[i]!;

          if (activeSessionRef.current && activeExecIdRef.current) {
            if (ch === '\x03') {
              stopActiveRef.current(true);
              return;
            }
            if (ch === '\r' || ch === '\n') {
              if (ch === '\n' && data[i - 1] === '\r') continue;
              term?.write('\r\n');
              const line = stdinBufferRef.current;
              stdinBufferRef.current = '';
              sendLiveStdinRef.current(line);
              continue;
            }
            if (ch === '\x7f') {
              if (stdinBufferRef.current.length > 0) {
                stdinBufferRef.current = stdinBufferRef.current.slice(0, -1);
                term?.write('\b \b');
              }
              continue;
            }
            if (ch >= ' ' || ch === '\t') {
              stdinBufferRef.current += ch;
              term?.write(ch);
            }
            continue;
          }

          if (busyRef.current) continue;

          if (ch === '\x03') {
            inputBufferRef.current = '';
            term?.write('^C');
            writePrompt(cwdRef.current, activeProjectIdRef.current);
            return;
          }

          if (ch === '\x0c') {
            const currentInput = inputBufferRef.current;
            term?.clear();
            writePrompt(cwdRef.current, activeProjectIdRef.current, false);
            if (currentInput) term?.write(currentInput);
            continue;
          }

          if (ch === '\r' || ch === '\n') {
            if (ch === '\n' && data[i - 1] === '\r') continue;
            const line = inputBufferRef.current;
            inputBufferRef.current = '';
            term?.write('\r\n');
            void runCommandRef.current(line);
            continue;
          }

          if (ch === '\x7f') {
            if (inputBufferRef.current.length > 0) {
              inputBufferRef.current = inputBufferRef.current.slice(0, -1);
              term?.write('\b \b');
            }
            continue;
          }

          if (ch >= ' ' || ch === '\t') {
            inputBufferRef.current += ch;
            term?.write(ch);
          }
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
  }, [writePrompt]);

  // Re-fit and focus xterm whenever Terminal tab becomes visible again
  useEffect(() => {
    if (!isVisible) return;
    const raf = window.requestAnimationFrame(() => {
      try {
        fitAddonRef.current?.fit();
        termRef.current?.focus();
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

  const handleClear = () => {
    setFallbackLines([]);
    if (activeProjectId) {
      const prev = projectBuffersRef.current.get(activeProjectId);
      projectBuffersRef.current.set(activeProjectId, {
        transcript: '',
        fallbackLines: [],
        cwd: cwdRef.current,
        history: prev?.history ?? historyRef.current,
      });
    }
    termRef.current?.clear();
    if (!activeSessionRef.current) {
      inputBufferRef.current = '';
      writePrompt(cwdRef.current, activeProjectId, false);
    }
    termRef.current?.focus();
  };

  const handleReset = () => {
    stopActiveExecution(false);
    setCwd('');
    cwdRef.current = '';
    inputBufferRef.current = '';
    setFallbackLines([]);
    if (activeProjectId) {
      persistSessionMeta(activeProjectId, '', historyRef.current);
    }
    termRef.current?.reset();
    if (activeProject) {
      const text = `\x1b[90mReset workspace terminal (${activeProject.name})\x1b[0m\n`;
      if (activeProjectId) {
        projectBuffersRef.current.set(activeProjectId, {
          transcript: '',
          fallbackLines: [],
          cwd: '',
          history: historyRef.current,
        });
      }
      writeRaw(text);
      writePrompt('', activeProjectId, false);
    }
    termRef.current?.focus();
  };

  return (
    <div className="cx-term-root">
      <div className="cx-term-header">
        <div className="cx-term-header-left">
          <span className="cx-term-cwd" data-testid="terminal-cwd" title={cwd ? `/${cwd}` : '/'}>
            <Folder size={12} />
            <span>cwd: {cwd ? `/${cwd}` : '/'}</span>
          </span>
          {runningLabel && (
            <span
              className="cx-term-status"
              data-testid="terminal-running-indicator"
            >
              <span className="cx-term-status-dot" />
              {runningStatus === 'compiling'
                ? `compiling ${runningLabel}`
                : runningStatus === 'loading_runtime'
                  ? `loading runtime (${runningLabel})`
                  : `running ${runningLabel}`}
            </span>
          )}
        </div>

        <div className="cx-term-actions">
          {activeSessionRef.current && (
            <button
              type="button"
              className="cx-btn cx-btn-danger"
              style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
              onClick={() => stopActiveExecution(true)}
              aria-label="Stop terminal process"
            >
              <Square size={10} /> Stop
            </button>
          )}
          <button
            type="button"
            className="cx-icon-btn"
            style={{ width: 26, height: 24 }}
            onClick={handleClear}
            title="Clear terminal (Ctrl+L)"
            aria-label="Clear terminal"
          >
            <Trash2 size={13} />
          </button>
          <button
            type="button"
            className="cx-btn"
            style={{ height: 24, padding: '0 8px', fontSize: 11.5 }}
            onClick={handleReset}
            title="Reset terminal session to project root"
          >
            <RotateCcw size={11} /> Reset
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="cx-term-viewport"
        data-testid="terminal-viewport"
        aria-label="Integrated workspace terminal"
        onClick={() => termRef.current?.focus()}
      />

      <div className="sr-only" aria-live="polite" data-testid="terminal-accessible-log">
        {fallbackLines.map((line, i) => (
          <div key={`${i}-${line}`}>{line}</div>
        ))}
      </div>
    </div>
  );
};
