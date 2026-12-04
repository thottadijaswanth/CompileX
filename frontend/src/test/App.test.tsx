import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../App';
import { CompileXDatabase } from '../database/db';

vi.mock('../components/Editor/monacoSetup', () => ({
  ensureMonacoConfigured: () => Promise.resolve(),
}));

vi.mock('@monaco-editor/react', () => {
  const MockEditor: React.FC<{
    value?: string;
    language?: string;
    theme?: string;
    onChange?: (val: string) => void;
  }> = ({ value = '', language = 'plaintext', theme = 'vs-dark', onChange }) => (
    <textarea
      data-testid="mock-monaco-editor"
      data-language={language}
      data-theme={theme}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
  return {
    default: MockEditor,
    loader: { config: vi.fn() },
  };
});

function setViewport(isMobile: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: isMobile && query.includes('767px'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe('CompileX App (Phase 1 & 2)', () => {
  let testDb: CompileXDatabase;

  beforeEach(async () => {
    setViewport(false);
    testDb = new CompileXDatabase(`app-test-${Date.now()}-${Math.random()}`);
  });

  it('renders the desktop workspace with persisted starter project and Monaco editor', async () => {
    render(<App database={testDb} />);

    expect(screen.getByText('CompileX')).toBeInTheDocument();
    expect(await screen.findByRole('tree', { name: 'Project Files' })).toBeInTheDocument();
    expect(await screen.findByTestId('mock-monaco-editor')).toHaveAttribute(
      'data-language',
      'python',
    );
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /run$/i })[0]).toBeEnabled();
    expect(screen.getByRole('button', { name: /run all/i })).toBeEnabled();
  });

  it('creates a new C++ project and opens its starter file', async () => {
    render(<App database={testDb} />);
    await screen.findByTestId('mock-monaco-editor');

    fireEvent.click(screen.getByRole('button', { name: 'New Project' }));
    const dialog = screen.getByRole('dialog', { name: 'New Project' });

    fireEvent.change(within(dialog).getByLabelText('Project Name'), {
      target: { value: 'Graph Solver' },
    });
    fireEvent.change(within(dialog).getByLabelText('Starter Template Language'), {
      target: { value: 'cpp' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create Project' }));

    expect(screen.getByTestId('mock-monaco-editor')).toHaveAttribute('data-language', 'cpp');
    expect(screen.getByRole('tab', { name: /main\.cpp/i })).toBeInTheDocument();
  });

  it('creates a file, asks confirmation before deleting it, and switches themes', async () => {
    render(<App database={testDb} />);
    await screen.findByTestId('mock-monaco-editor');

    fireEvent.click(screen.getByRole('button', { name: 'New File' }));
    const createDialog = screen.getByRole('dialog', { name: 'Create New File' });
    fireEvent.change(within(createDialog).getByLabelText('File Name'), {
      target: { value: 'Test.java' },
    });
    fireEvent.click(within(createDialog).getByRole('button', { name: 'Create' }));

    expect(screen.getByRole('tab', { name: /Test\.java/i })).toBeInTheDocument();
    expect(screen.getByTestId('mock-monaco-editor')).toHaveAttribute('data-language', 'java');

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Test.java' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const confirmDialog = screen.getByRole('dialog', { name: 'Delete "Test.java"' });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Delete' }));

    expect(screen.queryByRole('tab', { name: /Test\.java/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle theme' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(screen.getByTestId('mock-monaco-editor')).toHaveAttribute('data-theme', 'vs');
  });

  it('duplicates a project in the Projects sidebar panel', async () => {
    render(<App database={testDb} />);
    await screen.findByTestId('mock-monaco-editor');

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate My First Project' }));

    expect(screen.getAllByText('My First Project (Copy)').length).toBeGreaterThan(0);
  });

  it('switches to mobile navigation and drawer on small screens', async () => {
    setViewport(true);
    render(<App database={testDb} />);
    await screen.findByTestId('mock-monaco-editor');

    expect(screen.getByRole('navigation', { name: 'Mobile workspace navigation' })).toBeInTheDocument();
    expect(screen.getByLabelText('Editor quick keys')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open project explorer' }));
    expect(screen.getByRole('dialog', { name: 'Mobile workspace drawer' })).toBeInTheDocument();
  });
});
