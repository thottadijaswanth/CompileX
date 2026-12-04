import Dexie, { type Table } from 'dexie';
import type { EditorSettings, FileSystemNode, Project, TestCase } from '../types/ide';

export interface WorkspaceMetaRecord {
  key: 'workspace_meta';
  activeProjectId: string | null;
  settings: EditorSettings;
  hasInitialized: boolean;
}

export interface TerminalSessionRecord {
  projectId: string;
  cwd: string;
  history: string[];
  updatedAt: number;
}

export class CompileXDatabase extends Dexie {
  projects!: Table<Project, string>;
  nodes!: Table<FileSystemNode, string>;
  testCases!: Table<TestCase, string>;
  meta!: Table<WorkspaceMetaRecord, string>;
  terminalSessions!: Table<TerminalSessionRecord, string>;

  constructor(name = 'CompileXDB') {
    super(name);
    this.version(1).stores({
      projects: 'id, updatedAt',
      nodes: 'id, projectId, parentId, [projectId+parentId]',
      testCases: 'id, projectId',
      meta: 'key',
    });
    this.version(2).stores({
      projects: 'id, updatedAt',
      nodes: 'id, projectId, parentId, [projectId+parentId]',
      testCases: 'id, projectId',
      meta: 'key',
      terminalSessions: 'projectId',
    });
  }
}

export const db = new CompileXDatabase();
