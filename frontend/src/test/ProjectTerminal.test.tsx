import React from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WorkspaceProvider, useWorkspace } from '../store/workspaceStore';
import { CompileXDatabase } from '../database/db';
import { ProjectTerminal } from '../components/Terminal/ProjectTerminal';

const TerminalHarness: React.FC = () => {
  const { state } = useWorkspace();
  return (
    <div>
      <span data-testid="hydrated-flag">{state.hydrated ? 'yes' : 'no'}</span>
      <ProjectTerminal />
    </div>
  );
};

describe('ProjectTerminal (virtual workspace)', () => {
  it('executes virtual mkdir, cd, ls, and rejects shell escapes', async () => {
    const testDb = new CompileXDatabase(`vterm-test-${Date.now()}-${Math.random()}`);

    render(
      <WorkspaceProvider database={testDb}>
        <TerminalHarness />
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
});
