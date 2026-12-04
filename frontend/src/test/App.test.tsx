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

describe('CompileX App (UI & Execution Shell)', () => {
  let testDb: CompileXDatabase;

  beforeEach(async () => {
    setViewport(false);
    testDb = new CompileXDatabase(`app-test-${Date.now()}-${Math.random()}`);
  });

  it('renders the simplified toolbar with active filename left of Run and no language dropdown or Run All button', async () => {
    render(<App database={testDb} />);

    expect(screen.getByText('CompileX')).toBeInTheDocument();
    expect(await screen.findByRole('tree', { name: 'Project Files' })).toBeInTheDocument();
    expect(await screen.findByTestId('mock-monaco-editor')).toHaveAttribute(
      'data-language',
      'python',
    );
    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getByTestId('active-run-filename')).toHaveTextContent('main.py');
    expect(screen.getAllByRole('button', { name: /^Run$/i })[0]).toBeEnabled();
    expect(screen.queryByLabelText('Programming language')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: /run all/i }),
    ).not.toBeInTheDocument();
  });

  it('switches activity bar tools cleanly and removes runtime explanation from Settings', async () => {
    render(<App database={testDb} />);
    await screen.findByTestId('mock-monaco-editor');

    fireEvent.click(screen.getByRole('button', { name: 'Test Cases' }));
    expect(screen.getByRole('tab', { name: 'Test Cases' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Run All' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }));
    expect(screen.getByRole('tab', { name: 'Terminal' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Run Console' }));
    expect(screen.getByRole('tab', { name: 'Console' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Workspace Settings' }));
    const settingsDialog = screen.getByRole('dialog', { name: 'Workspace Settings' });
    expect(
      within(settingsDialog).queryByText(/Browser Execution Runtimes/i),
    ).not.toBeInTheDocument();
    fireEvent.click(within(settingsDialog).getByRole('button', { name: 'Done' }));
  });

  it('creates a new C++ project, updates active filename in toolbar, and disables Run when no file is open', async () => {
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
    expect(screen.getByTestId('active-run-filename')).toHaveTextContent('main.cpp');

    fireEvent.click(screen.getByRole('button', { name: 'Close main.cpp' }));
    expect(screen.getByTestId('active-run-filename')).toHaveTextContent('No file selected');
    expect(screen.getAllByRole('button', { name: /^Run$/i })[0]).toBeDisabled();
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
    expect(screen.getByTestId('active-run-filename')).toHaveTextContent('Test.java');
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

  it('switches cleanly across all Android mobile toolbar, floating dock destinations, and drawer', async () => {
    setViewport(true);
    render(<App database={testDb} />);
    await screen.findByTestId('mock-monaco-editor');

    const dock = screen.getByRole('navigation', { name: 'Mobile workspace navigation' });
    expect(dock).toBeInTheDocument();
    expect(screen.getByLabelText('Editor quick keys')).toBeInTheDocument();
    expect(screen.getByTestId('active-run-filename')).toHaveTextContent('main.py');

    // Logo / Files drawer
    fireEvent.click(screen.getByRole('button', { name: 'Open project explorer' }));
    expect(screen.getByRole('dialog', { name: 'Mobile workspace drawer' })).toBeInTheDocument();
    fireEvent.click(within(dock).getByRole('button', { name: 'Files' }));
    expect(screen.queryByRole('dialog', { name: 'Mobile workspace drawer' })).not.toBeInTheDocument();

    // Console, Debug, Terminal, Test Cases, History, More
    fireEvent.click(within(dock).getByRole('button', { name: 'Console' }));
    expect(screen.getByTestId('console-status')).toBeInTheDocument();

    fireEvent.click(within(dock).getByRole('button', { name: 'Debug' }));
    expect(screen.getByText(/Diagnostics & Debug/i)).toBeInTheDocument();

    fireEvent.click(within(dock).getByRole('button', { name: 'Terminal' }));
    expect(screen.getByTestId('terminal-cwd')).toBeInTheDocument();

    fireEvent.click(within(dock).getByRole('button', { name: 'Test Cases' }));
    expect(screen.getByRole('button', { name: 'Run All' })).toBeInTheDocument();

    fireEvent.click(within(dock).getByRole('button', { name: 'History' }));
    expect(screen.getByText('Execution History')).toBeInTheDocument();

    fireEvent.click(within(dock).getByRole('button', { name: 'More' }));
    expect(screen.getByRole('dialog', { name: 'More workspace options' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close menu' }));

    // Topbar three-dot menu
    fireEvent.click(screen.getByRole('button', { name: 'Toolbar actions menu' }));
    expect(screen.getByRole('menu', { name: 'Mobile toolbar menu' })).toBeInTheDocument();
  });
});
