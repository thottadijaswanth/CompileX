import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { CompileXDatabase } from '../database/db';
import {
  loadWorkspaceFromDb,
  persistFileContent,
  persistProjectAndNodes,
} from '../database/workspacePersistence';
import { WorkspaceProvider, useWorkspace } from '../store/workspaceStore';
import { createStarterProject } from '../utils/templates';

describe('IndexedDB persistence and workspace restoration', () => {
  it('seeds a starter project only on first launch and restores existing data thereafter', async () => {
    const testDb = new CompileXDatabase(`test-seed-${Date.now()}-${Math.random()}`);

    const firstLoad = await loadWorkspaceFromDb(testDb);
    expect(firstLoad.projects).toHaveLength(1);
    const project = firstLoad.projects[0]!;
    const mainFile = firstLoad.nodes.find((n) => n.type === 'file')!;

    await persistFileContent(mainFile.id, 'print("persisted across restart")', Date.now(), testDb);

    const secondLoad = await loadWorkspaceFromDb(testDb);
    expect(secondLoad.projects).toHaveLength(1);
    expect(secondLoad.projects[0]?.id).toBe(project.id);
    const restoredFile = secondLoad.nodes.find((n) => n.id === mainFile.id);
    expect(restoredFile?.content).toBe('print("persisted across restart")');

    await testDb.delete();
  });

  it('persists structural edits and debounced content across WorkspaceProvider remounts', async () => {
    const dbName = `test-remount-${Date.now()}-${Math.random()}`;
    const testDb1 = new CompileXDatabase(dbName);

    const Harness: React.FC = () => {
      const { state, activeFile, createNode, updateFileContent } = useWorkspace();
      return (
        <div>
          <span data-testid="save-status">{state.saveStatus}</span>
          <span data-testid="active-name">{activeFile?.name ?? ''}</span>
          <span data-testid="active-content">{activeFile?.content ?? ''}</span>
          <button
            type="button"
            onClick={() => {
              if (state.activeProjectId) {
                createNode(state.activeProjectId, null, 'notes.py', 'file');
              }
            }}
          >
            Add File
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeFile) {
                updateFileContent(activeFile.id, 'x = 999\nprint(x)');
              }
            }}
          >
            Edit Active
          </button>
        </div>
      );
    };

    const firstRender = render(
      <WorkspaceProvider database={testDb1}>
        <Harness />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('save-status')).toHaveTextContent(/^saved$/);
    });

    act(() => {
      screen.getByRole('button', { name: 'Add File' }).click();
    });
    await waitFor(() => {
      expect(screen.getByTestId('active-name')).toHaveTextContent(/^notes\.py$/);
    });

    act(() => {
      screen.getByRole('button', { name: 'Edit Active' }).click();
    });
    expect(screen.getByTestId('save-status')).toHaveTextContent(/^unsaved$/);

    await waitFor(
      () => {
        expect(screen.getByTestId('save-status')).toHaveTextContent(/^saved$/);
      },
      { timeout: 2500 },
    );

    firstRender.unmount();
    testDb1.close();

    // Simulate closing browser and reopening with a fresh database handle
    const testDb2 = new CompileXDatabase(dbName);
    render(
      <WorkspaceProvider database={testDb2}>
        <Harness />
      </WorkspaceProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('save-status')).toHaveTextContent(/^saved$/);
    });
    expect(screen.getByTestId('active-name')).toHaveTextContent(/^notes\.py$/);
    expect(screen.getByTestId('active-content')).toHaveTextContent('x = 999');

    await testDb2.delete();
  });

  it('does not re-seed starter project if user deleted all projects', async () => {
    const testDb = new CompileXDatabase(`test-empty-respect-${Date.now()}-${Math.random()}`);
    const starter = createStarterProject('c', 'Temp');
    await persistProjectAndNodes(starter.project, starter.nodes, starter.project.id, testDb);
    await testDb.projects.clear();
    await testDb.nodes.clear();

    const loaded = await loadWorkspaceFromDb(testDb);
    expect(loaded.projects).toHaveLength(0);
    await testDb.delete();
  });
});
