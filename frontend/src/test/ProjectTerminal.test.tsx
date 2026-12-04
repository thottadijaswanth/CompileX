import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkspaceProvider, useWorkspace } from '../store/workspaceStore';
import { CompileXDatabase } from '../database/db';
import { ProjectTerminal } from '../components/Terminal/ProjectTerminal';
import { BottomPanel } from '../components/Layout/BottomPanel';
import type { BottomPanelTab } from '../types/ide';

const xtermState = {
  onDataHandler: null as ((data: string) => void) | null,
  written: '',
};

vi.mock('@xterm/xterm', () => {
  class MockTerminal {
    loadAddon() {}
    open() {}
    hasSelection() {
      return false;
    }
    getSelection() {
      return '';
    }
    attachCustomKeyEventHandler() {}
    write(chunk: string) {
      xtermState.written += chunk;
    }
    clear() {
      xtermState.written = '';
    }
    reset() {
      xtermState.written = '';
    }
    focus() {}
    dispose() {}
    onData(cb: (data: string) => void) {
      xtermState.onDataHandler = cb;
      return { dispose: () => undefined };
    }
  }
  return { Terminal: MockTerminal };
});

vi.mock('@xterm/addon-fit', () => {
  class MockFitAddon {
    fit() {}
  }
  return { FitAddon: MockFitAddon };
});

function typeTerminalCommand(cmd: string) {
  act(() => {
    xtermState.onDataHandler?.(cmd);
    xtermState.onDataHandler?.('\r');
  });
}

const TerminalHarness: React.FC<{ database: CompileXDatabase }> = ({ database }) => {
  const { state } = useWorkspace();
  return (
    <div>
      <span data-testid="hydrated-flag">{state.hydrated ? 'yes' : 'no'}</span>
      <ProjectTerminal database={database} />
    </div>
  );
};

const PanelPersistenceHarness: React.FC<{ database: CompileXDatabase }> = ({ database }) => {
  const { state } = useWorkspace();
  const [tab, setTab] = useState<BottomPanelTab>('terminal');
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div>
      <span data-testid="hydrated-flag">{state.hydrated ? 'yes' : 'no'}</span>
      <BottomPanel
        database={database}
        activeTab={tab}
        collapsed={collapsed}
        height={220}
        runState={{
          status: 'idle',
          segments: [],
          durationMs: null,
          exitCode: null,
          errorMessage: null,
        }}
        canRun
        onRun={() => undefined}
        onStop={() => undefined}
        onClearConsole={() => undefined}
        onSendInput={() => undefined}
        testCases={[]}
        testResults={{}}
        isRunningAll={false}
        batchError={null}
        onAddTestCase={() => undefined}
        onUpdateTestCase={() => undefined}
        onDuplicateTestCase={() => undefined}
        onDeleteTestCase={() => undefined}
        onRunOneTestCase={() => undefined}
        onRunAllTestCases={() => undefined}
        onSelectTab={(t) => {
          setTab(t);
          setCollapsed(false);
        }}
        onToggleCollapse={() => setCollapsed((c) => !c)}
      />
    </div>
  );
};

describe('ProjectTerminal (single integrated xterm output without duplicate renderer)', () => {
  beforeEach(() => {
    xtermState.onDataHandler = null;
    xtermState.written = '';
  });

  it('executes commands directly in xterm with zero duplicate log elements or bottom input bars', async () => {
    const testDb = new CompileXDatabase(`vterm-test-${Date.now()}-${Math.random()}`);

    render(
      <WorkspaceProvider database={testDb}>
        <TerminalHarness database={testDb} />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('hydrated-flag')).toHaveTextContent('yes');
    });

    expect(screen.queryByLabelText('Restricted terminal command input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('terminal-accessible-log')).not.toBeInTheDocument();

    typeTerminalCommand('mkdir practice');
    await waitFor(() => {
      expect(xtermState.written).toContain('mkdir practice');
    });

    typeTerminalCommand('cd practice');
    await waitFor(() => {
      expect(screen.getByTestId('terminal-cwd')).toHaveTextContent('cwd: /practice');
    });

    typeTerminalCommand('cd ../..');
    await waitFor(() => {
      expect(xtermState.written).toMatch(/Cannot navigate above project root/i);
    });

    typeTerminalCommand('ls; rm -rf /');
    await waitFor(() => {
      expect(xtermState.written).toMatch(/Shell operators/i);
    });

    // Verify typed commands are written only once in the terminal buffer (never duplicated)
    const mkdirOccurrences = xtermState.written.match(/mkdir practice/g) ?? [];
    expect(mkdirOccurrences.length).toBe(1);

    await testDb.delete();
  });

  it('preserves terminal cwd and transcript across Console/TestCases tab switches and collapse', async () => {
    const testDb = new CompileXDatabase(`vterm-persist-${Date.now()}-${Math.random()}`);

    render(
      <WorkspaceProvider database={testDb}>
        <PanelPersistenceHarness database={testDb} />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('hydrated-flag')).toHaveTextContent('yes');
    });

    typeTerminalCommand('mkdir java');
    await waitFor(() => {
      expect(xtermState.written).toContain('mkdir java');
    });

    typeTerminalCommand('cd java');
    await waitFor(() => {
      expect(screen.getByTestId('terminal-cwd')).toHaveTextContent('cwd: /java');
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Console' }));
    fireEvent.click(screen.getByLabelText('Collapse panel'));
    fireEvent.click(screen.getByRole('tab', { name: 'Test Cases' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));

    expect(screen.getByTestId('terminal-cwd')).toHaveTextContent('cwd: /java');
    expect(xtermState.written).toContain('mkdir java');

    await testDb.delete();
  });
});
