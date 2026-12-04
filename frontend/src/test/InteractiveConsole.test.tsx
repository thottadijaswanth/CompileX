import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InteractiveConsole } from '../components/Console/InteractiveConsole';
import type { InteractiveRunState } from '../hooks/useInteractiveRun';

describe('InteractiveConsole', () => {
  it('displays unified stdout/stdin/stderr stream and submits inline stdin when running', () => {
    const onSendInput = vi.fn();
    const onStop = vi.fn();
    const onClear = vi.fn();
    const onRun = vi.fn();

    const runState: InteractiveRunState = {
      status: 'running',
      segments: [
        { id: '1', kind: 'stdout', text: 'Enter your name: ' },
        { id: '2', kind: 'stdin', text: 'Alice\n' },
        { id: '3', kind: 'stdout', text: 'Hello Alice\nEnter age: ' },
      ],
      durationMs: null,
      exitCode: null,
      errorMessage: null,
    };

    render(
      <InteractiveConsole
        runState={runState}
        canRun
        onRun={onRun}
        onStop={onStop}
        onClear={onClear}
        onSendInput={onSendInput}
      />,
    );

    expect(screen.getByTestId('console-status')).toHaveTextContent('Running');
    expect(screen.getByText(/Hello Alice/)).toBeInTheDocument();

    const input = screen.getByLabelText('Program standard input');
    fireEvent.change(input, { target: { value: '22' } });
    fireEvent.submit(input.closest('form')!);

    expect(onSendInput).toHaveBeenCalledWith('22');

    fireEvent.click(screen.getByRole('button', { name: /stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('displays completion duration and clears console history on Clear', () => {
    const onClear = vi.fn();
    const runState: InteractiveRunState = {
      status: 'completed',
      segments: [{ id: '1', kind: 'stdout', text: 'Done\n' }],
      durationMs: 42,
      exitCode: 0,
      errorMessage: null,
    };

    render(
      <InteractiveConsole
        runState={runState}
        canRun
        onRun={vi.fn()}
        onStop={vi.fn()}
        onClear={onClear}
        onSendInput={vi.fn()}
      />,
    );

    expect(screen.getByTestId('console-status')).toHaveTextContent('Completed');
    expect(screen.getByText('42 ms · exit 0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
