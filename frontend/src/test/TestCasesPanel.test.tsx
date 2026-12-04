import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TestCasesPanel } from '../components/TestCases/TestCasesPanel';
import type { TestCase } from '../types/ide';

const sampleCases: TestCase[] = [
  {
    id: 'tc-1',
    projectId: 'p1',
    name: 'TC1',
    input: '5 10',
    expectedOutput: '15',
    comparisonMode: 'normalized',
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'tc-2',
    projectId: 'p1',
    name: 'TC2',
    input: '2 3',
    expectedOutput: '',
    comparisonMode: 'normalized',
    createdAt: 2,
    updatedAt: 2,
  },
];

describe('TestCasesPanel', () => {
  it('renders separate Input and Output sections with aggregate counts', () => {
    const onRunOne = vi.fn();
    const onRunAll = vi.fn();

    render(
      <TestCasesPanel
        testCases={sampleCases}
        results={{
          'tc-1': {
            testCaseId: 'tc-1',
            status: 'passed',
            actualOutput: '15\n',
            stderr: '',
            durationMs: 14,
          },
          'tc-2': {
            testCaseId: 'tc-2',
            status: 'executed',
            actualOutput: '5\n',
            stderr: '',
            durationMs: 11,
          },
        }}
        comparisonMode="normalized"
        isRunningAll={false}
        canRun
        batchError={null}
        onChangeComparisonMode={vi.fn()}
        onAdd={vi.fn()}
        onUpdate={vi.fn()}
        onDuplicate={vi.fn()}
        onDelete={vi.fn()}
        onRunOne={onRunOne}
        onRunAll={onRunAll}
      />,
    );

    expect(screen.getByText('Input Section')).toBeInTheDocument();
    expect(screen.getByText('Output Section')).toBeInTheDocument();
    expect(screen.getByText('Total: 2')).toBeInTheDocument();
    expect(screen.getByText('Passed: 1')).toBeInTheDocument();
    expect(screen.getByText('Executed: 1')).toBeInTheDocument();
    expect(screen.getByText('Not provided')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Run TC1' }));
    expect(onRunOne).toHaveBeenCalledWith('tc-1');

    fireEvent.click(screen.getByRole('button', { name: 'Run All' }));
    expect(onRunAll).toHaveBeenCalledTimes(1);
  });
});
