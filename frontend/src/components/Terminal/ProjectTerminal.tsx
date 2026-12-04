import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Terminal as XTermTerminal } from '@xterm/xterm';
import type { FitAddon as XTermFitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Trash2 } from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import { executeVirtualTerminalCommand } from '../../runtime/virtualTerminal';

export const ProjectTerminal: React.FC = () => {
  const {
    state,
    activeProject,
    activeProjectNodes,
    createNode,
    deleteNode,
  } = useWorkspace();

  const [cwd, setCwd] = useState('');
  const [busy, setBusy] = useState(false);
  const [fallbackInput, setFallbackInput] = useState('');
  const [fallbackLines, setFallbackLines] = useState<string[]>([
    'CompileX Virtual Workspace Terminal. Type "help" for supported commands.',
  ]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTermTerminal | null>(null);
  const fitRef = useRef<XTermFitAddon | null>(null);
  const lineBufferRef = useRef('');
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;

  const projectRef = useRef(activeProject);
  projectRef.current = activeProject;
  const nodesRef = useRef(activeProjectNodes);
  nodesRef.current = activeProjectNodes;

  useEffect(() => {
    setCwd('');
  }, [activeProject?.id]);

  const writePrompt = useCallback((nextCwd: string) => {
    const promptCwd = nextCwd ? `/${nextCwd}` : '/';
    termRef.current?.write(`\r\n\x1b[36mcompilex:${promptCwd}$\x1b[0m `);
  }, []);

  const runCommand = useCallback(
    async (rawCommand: string) => {
      const trimmed = rawCommand.trim();
      const project = projectRef.current;

      if (!trimmed) {
        writePrompt(cwdRef.current);
        return;
      }

      if (!project) {
        termRef.current?.writeln('\r\nNo active project selected.');
        writePrompt(cwdRef.current);
        return;
      }

      historyRef.current = [...historyRef.current.slice(-49), trimmed];
      historyIdxRef.current = historyRef.current.length;

      setBusy(true);
      try {
        const res = await executeVirtualTerminalCommand(trimmed, cwdRef.current, {
          projectId: project.id,
          nodes: nodesRef.current,
          createNode,
          deleteNode,
        });

        if (res.clear) {
          termRef.current?.clear();
          setFallbackLines([]);
          writePrompt(res.cwd);
          return;
        }

        setCwd(res.cwd);
        cwdRef.current = res.cwd;

        if (res.stdout) {
          termRef.current?.write(`\r\n${res.stdout.replace(/\n/g, '\r\n').replace(/\r\n$/, '')}`);
        }
        if (res.stderr) {
          termRef.current?.write(
            `\r\n\x1b[31m${res.stderr.replace(/\n/g, '\r\n').replace(/\r\n$/, '')}\x1b[0m`,
          );
        }

        const mergedOutput = [res.stdout, res.stderr].filter(Boolean).join('\n');
        setFallbackLines((prev) =>
          mergedOutput ? [...prev, `$ ${trimmed}`, mergedOutput] : [...prev, `$ ${trimmed}`],
        );

        writePrompt(res.cwd);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Virtual terminal error.';
        termRef.current?.write(`\r\n\x1b[31m${msg}\x1b[0m`);
        setFallbackLines((prev) => [...prev, `$ ${trimmed}`, msg]);
        writePrompt(cwdRef.current);
      } finally {
        setBusy(false);
      }
    },
    [createNode, deleteNode, writePrompt],
  );

  useEffect(() => {
    if (import.meta.env.MODE === 'test' || !containerRef.current) return;

    let cancelled = false;
    let term: XTermTerminal | null = null;
    let disposeData: { dispose: () => void } | null = null;
    let resizeObserver: ResizeObserver | null = null;

    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
      ]);
      if (cancelled || !containerRef.current) return;

      const isDark = state.settings.theme === 'dark';
      term = new Terminal({
        convertEol: true,
        cursorBlink: true,
        fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
        fontSize: 13,
        theme: isDark
          ? { background: '#1e1e1e', foreground: '#e4e4e7', cursor: '#3b82f6' }
          : { background: '#ffffff', foreground: '#18181b', cursor: '#2563eb' },
      });
      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(containerRef.current);
      fitAddon.fit();

      term.writeln('CompileX Virtual Workspace Terminal (type "help" for commands)');
      term.write('\x1b[36mcompilex:/$\x1b[0m ');

      termRef.current = term;
      fitRef.current = fitAddon;

      disposeData = term.onData((data) => {
        if (!term) return;
        if (data === '\r') {
          const cmd = lineBufferRef.current;
          lineBufferRef.current = '';
          void runCommand(cmd);
          return;
        }

        if (data === '\u007f') {
          if (lineBufferRef.current.length > 0) {
            lineBufferRef.current = lineBufferRef.current.slice(0, -1);
            term.write('\b \b');
          }
          return;
        }

        if (data === '\x1b[A') {
          const hist = historyRef.current;
          if (hist.length === 0) return;
          const nextIdx = Math.max(0, historyIdxRef.current - 1);
          historyIdxRef.current = nextIdx;
          const entry = hist[nextIdx] ?? '';
          while (lineBufferRef.current.length > 0) {
            lineBufferRef.current = lineBufferRef.current.slice(0, -1);
            term.write('\b \b');
          }
          lineBufferRef.current = entry;
          term.write(entry);
          return;
        }

        if (data === '\x1b[B') {
          const hist = historyRef.current;
          if (hist.length === 0) return;
          const nextIdx = Math.min(hist.length, historyIdxRef.current + 1);
          historyIdxRef.current = nextIdx;
          const entry = hist[nextIdx] ?? '';
          while (lineBufferRef.current.length > 0) {
            lineBufferRef.current = lineBufferRef.current.slice(0, -1);
            term.write('\b \b');
          }
          lineBufferRef.current = entry;
          term.write(entry);
          return;
        }

        if (data >= ' ' && data !== '\x7f') {
          lineBufferRef.current += data;
          term.write(data);
        }
      });

      resizeObserver =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              try {
                fitAddon.fit();
              } catch {
                // Ignore during unmount
              }
            })
          : null;
      resizeObserver?.observe(containerRef.current);
    })();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      disposeData?.dispose();
      term?.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [runCommand]);

  useEffect(() => {
    if (!termRef.current) return;
    const isDark = state.settings.theme === 'dark';
    termRef.current.options.theme = isDark
      ? { background: '#1e1e1e', foreground: '#e4e4e7', cursor: '#3b82f6' }
      : { background: '#ffffff', foreground: '#18181b', cursor: '#2563eb' };
  }, [state.settings.theme]);

  const handleClear = () => {
    termRef.current?.clear();
    setFallbackLines([]);
    writePrompt(cwd);
  };

  return (
    <div className="cx-console">
      <div className="cx-console-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span className="cx-status-pill" data-testid="terminal-cwd">
            cwd: {cwd ? `/${cwd}` : '/'}
          </span>
          <span
            style={{
              fontSize: 11.5,
              color: 'var(--text-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Virtual commands: ls, pwd, cd, mkdir, touch, cat, rm, python, gcc, g++, javac, java
          </span>
        </div>

        <button type="button" className="cx-btn" onClick={handleClear}>
          <Trash2 size={12} /> Clear
        </button>
      </div>

      {import.meta.env.MODE === 'test' ? (
        <div className="cx-console-surface">
          {fallbackLines.map((line, idx) => (
            <div key={idx} className="cx-console-stream">
              {line}
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cmd = fallbackInput;
              setFallbackInput('');
              void runCommand(cmd);
            }}
            style={{ display: 'flex', gap: 6, marginTop: 6 }}
          >
            <span>compilex:{cwd ? `/${cwd}` : '/'}$</span>
            <input
              aria-label="Restricted terminal command input"
              className="cx-console-inline-input"
              disabled={busy}
              value={fallbackInput}
              onChange={(e) => setFallbackInput(e.target.value)}
            />
          </form>
        </div>
      ) : (
        <div
          ref={containerRef}
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            padding: '6px 8px',
            background: 'var(--bg-editor)',
          }}
        />
      )}
    </div>
  );
};
