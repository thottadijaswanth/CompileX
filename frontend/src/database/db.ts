import Dexie, { type Table } from 'dexie';
import type { EditorSettings, FileSystemNode, Project, TestCase } from '../types/ide';

export interface WorkspaceMetaRecord {
  key: 'workspace_meta';
  activeProjectId: string | null;
  settings: EditorSettings;
  hasInitialized: boolean;
}

export class CompileXDatabase extends Dexie {
  projects!: Table<Project, string>;
  nodes!: Table<FileSystemNode, string>;
  testCases!: Table<TestCase, string>;
  meta!: Table<WorkspaceMetaRecord, string>;

  constructor(name = 'CompileXDB') {
    super(name);
    this.version(1).stores({
      projects: 'id, updatedAt',
      nodes: 'id, projectId, parentId, [projectId+parentId]',
      testCases: 'id, projectId',
      meta: 'key',
    });
  }
}

export const db = new CompileXDatabase();
