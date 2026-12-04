import { describe, expect, it } from 'vitest';
import {
  createFallbackWorkspaceState,
  workspaceReducer,
} from '../store/workspaceStore';
import { createStarterProject } from '../utils/templates';

describe('workspaceReducer', () => {
  it('creates a new project and selects it', () => {
    const initial = createFallbackWorkspaceState();
    const { project, nodes } = createStarterProject('java', 'Java Demo');

    const next = workspaceReducer(initial, {
      type: 'CREATE_PROJECT',
      project,
      nodes,
    });

    expect(next.projects).toHaveLength(2);
    expect(next.activeProjectId).toBe(project.id);
    expect(next.nodes.some((n) => n.projectId === project.id && n.name === 'Main.java')).toBe(
      true,
    );
  });

  it('creates, renames, updates content, and recursively deletes folders', () => {
    const initial = createFallbackWorkspaceState();
    const projectId = initial.activeProjectId!;

    const withFolder = workspaceReducer(initial, {
      type: 'CREATE_NODE',
      node: {
        id: 'folder-1',
        projectId,
        parentId: null,
        name: 'algorithms',
        type: 'folder',
        createdAt: 1,
        updatedAt: 1,
      },
    });

    const withFile = workspaceReducer(withFolder, {
      type: 'CREATE_NODE',
      node: {
        id: 'file-1',
        projectId,
        parentId: 'folder-1',
        name: 'sort.py',
        type: 'file',
        content: 'def sort_list(xs): return sorted(xs)',
        createdAt: 1,
        updatedAt: 1,
      },
    });

    const activeAfterCreate = withFile.projects.find((p) => p.id === projectId)!;
    expect(activeAfterCreate.activeFileId).toBe('file-1');
    expect(activeAfterCreate.openTabIds).toContain('file-1');

    const withRename = workspaceReducer(withFile, {
      type: 'RENAME_NODE',
      nodeId: 'file-1',
      name: 'quicksort.py',
    });
    expect(withRename.nodes.find((n) => n.id === 'file-1')?.name).toBe('quicksort.py');

    const withEdit = workspaceReducer(withRename, {
      type: 'UPDATE_FILE_CONTENT',
      fileId: 'file-1',
      content: 'print("updated")',
      updatedAt: 2,
    });
    expect(withEdit.dirtyFileIds).toContain('file-1');

    const afterDelete = workspaceReducer(withEdit, {
      type: 'DELETE_NODE',
      nodeId: 'folder-1',
    });
    expect(afterDelete.nodes.some((n) => n.id === 'folder-1' || n.id === 'file-1')).toBe(false);
    expect(afterDelete.dirtyFileIds).not.toContain('file-1');
    const activeAfterDelete = afterDelete.projects.find((p) => p.id === projectId)!;
    expect(activeAfterDelete.openTabIds).not.toContain('file-1');
  });
});
