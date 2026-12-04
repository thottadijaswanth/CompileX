export type LanguageId = 'c' | 'cpp' | 'java' | 'python';

export type NodeType = 'file' | 'folder';

export type ThemeMode = 'dark' | 'light';

export type SidebarSection = 'explorer' | 'search' | 'projects' | 'settings';

export type BottomPanelTab = 'console' | 'testcases' | 'terminal';

export type MobileViewTab =
  | 'editor'
  | 'console'
  | 'debug'
  | 'terminal'
  | 'testcases'
  | 'history';

export interface ExecutionHistoryEntry {
  id: string;
  executionId: string;
  projectId: string;
  entryFile: string;
  language: LanguageId;
  status: string;
  exitCode: number | null;
  durationMs: number | null;
  outputPreview: string;
  origin: 'console' | 'terminal' | 'batch';
  timestamp: number;
}

export type SaveStatus = 'loading' | 'saving' | 'saved' | 'unsaved' | 'error';

export interface TestCase {
  id: string;
  projectId: string;
  name: string;
  input: string;
  expectedOutput?: string;
  comparisonMode: 'normalized' | 'strict';
  createdAt: number;
  updatedAt: number;
}

export interface FileSystemNode {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  type: NodeType;
  content?: string;
  languageOverride?: LanguageId;
  createdAt: number;
  updatedAt: number;
}

export interface TreeNode extends FileSystemNode {
  children: TreeNode[];
  path: string;
}

export interface Project {
  id: string;
  name: string;
  defaultLanguage: LanguageId;
  activeFileId: string | null;
  openTabIds: string[];
  expandedFolderIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface EditorSettings {
  theme: ThemeMode;
  fontSize: number;
  tabSize: number;
  wordWrap: 'on' | 'off';
  minimap: boolean;
}

export interface SearchMatch {
  fileId: string;
  fileName: string;
  filePath: string;
  lineNumber: number;
  column: number;
  lineText: string;
}

export interface CursorPosition {
  lineNumber: number;
  column: number;
}
