import React, { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkspaceProvider, useWorkspace } from '../store/workspaceStore';
import { CompileXDatabase } from '../database/db';
import { ProjectTerminal } from '../components/Terminal/ProjectTerminal';
import { BottomPanel } from '../components/Layout/BottomPanel';
import type { BottomPanelTab } from '../types/ide';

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
        comparisonMode="normalized"
        isRunningAll={false}
        batchError={null}
        onChangeComparisonMode={() => undefined}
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

describe('ProjectTerminal (virtual workspace)', () => {
  it('executes virtual mkdir, cd, ls, and rejects shell escapes', async () => {
    const testDb = new CompileXDatabase(`vterm-test-${Date.now()}-${Math.random()}`);

    render(
      <WorkspaceProvider database={testDb}>
        <TerminalHarness database={testDb} />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('hydrated-flag')).toHaveTextContent('yes');
    });

    const input = screen.getByLabelText('Restricted terminal command input');

    fireEvent.change(input, { target: { value: 'mkdir practice' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText('$ mkdir practice')).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: 'cd practice' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByTestId('terminal-cwd')).toHaveTextContent('cwd: /practice');
    });

    fireEvent.change(input, { target: { value: 'cd ../..' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText(/Cannot navigate above project root/i)).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: 'ls; rm -rf /' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText(/Shell operators/i)).toBeInTheDocument();
    });

    await testDb.delete();
  });

  it('preserves terminal cwd and output across Console/TestCases tab switches and collapse', async () => {
    const testDb = new CompileXDatabase(`vterm-persist-${Date.now()}-${Math.random()}`);

    render(
      <WorkspaceProvider database={testDb}>
        <PanelPersistenceHarness database={testDb} />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('hydrated-flag')).toHaveTextContent('yes');
    });

    const input = screen.getByLabelText('Restricted terminal command input');
    fireEvent.change(input, { target: { value: 'mkdir java' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByText('$ mkdir java')).toBeInTheDocument();
    });

    fireEvent.change(input, { target: { value: 'cd java' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(screen.getByTestId('terminal-cwd')).toHaveTextContent('cwd: /java');
    });

    // Switch to Console, collapse, switch to Test Cases, then back to Terminal
    fireEvent.click(screen.getByRole('tab', { name: 'Console' }));
    fireEvent.click(screen.getByLabelText('Collapse panel'));
    fireEvent.click(screen.getByRole('tab', { name: 'Test Cases' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));

    expect(screen.getByTestId('terminal-cwd')).toHaveTextContent('cwd: /java');
    expect(screen.getByText('$ mkdir java')).toBeInTheDocument();

    await testDb.delete();
  });
});
