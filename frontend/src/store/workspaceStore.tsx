import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import type {
  EditorSettings,
  FileSystemNode,
  LanguageId,
  NodeType,
  Project,
  SaveStatus,
} from '../types/ide';
import { createId } from '../utils/id';
import { createStarterProject } from '../utils/templates';
import {
  collectDescendantIds,
  hasSiblingWithName,
  isDescendantOrSelf,
  validateNodeName,
} from '../utils/fileTree';
import { CompileXDatabase, db } from '../database/db';
import {
  DEFAULT_SETTINGS,
  formatStorageError,
  loadWorkspaceFromDb,
  persistFileContent,
  persistMetaPreferences,
  persistNodeAndProject,
  persistNodesDeletion,
  persistProjectAndNodes,
  persistProjectDeletion,
  persistProjectRecord,
  requestPersistentStorage,
} from '../database/workspacePersistence';

export interface WorkspaceState {
  hydrated: boolean;
  projects: Project[];
  nodes: FileSystemNode[];
  activeProjectId: string | null;
  dirtyFileIds: string[];
  settings: EditorSettings;
  saveStatus: SaveStatus;
  saveError: string | null;
  isPersistentStorage: boolean;
}

export type ActionResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

type WorkspaceAction =
  | {
      type: 'HYDRATE_WORKSPACE';
      projects: Project[];
      nodes: FileSystemNode[];
      activeProjectId: string | null;
      settings: EditorSettings;
    }
  | { type: 'SET_PERSISTENT_STORAGE'; persisted: boolean }
  | { type: 'SET_SAVE_STATUS'; status: SaveStatus; error?: string | null }
  | { type: 'MARK_FILE_SAVED'; fileId: string; remainingDirtyCount: number }
  | { type: 'CREATE_PROJECT'; project: Project; nodes: FileSystemNode[] }
  | { type: 'SELECT_PROJECT'; projectId: string }
  | { type: 'RENAME_PROJECT'; projectId: string; name: string }
  | { type: 'DELETE_PROJECT'; projectId: string }
  | { type: 'SET_PROJECT_LANGUAGE'; projectId: string; language: LanguageId }
  | { type: 'CREATE_NODE'; node: FileSystemNode }
  | { type: 'RENAME_NODE'; nodeId: string; name: string }
  | { type: 'DELETE_NODE'; nodeId: string }
  | { type: 'MOVE_NODE'; nodeId: string; targetParentId: string | null }
  | { type: 'OPEN_FILE'; fileId: string }
  | { type: 'CLOSE_TAB'; fileId: string }
  | { type: 'SET_ACTIVE_FILE'; fileId: string }
  | { type: 'UPDATE_FILE_CONTENT'; fileId: string; content: string; updatedAt: number }
  | { type: 'SET_FILE_LANGUAGE'; fileId: string; language: LanguageId | undefined }
  | { type: 'TOGGLE_FOLDER'; folderId: string }
  | { type: 'UPDATE_SETTINGS'; settings: Partial<EditorSettings> };

export function createInitialWorkspaceState(): WorkspaceState {
  return {
    hydrated: false,
    projects: [],
    nodes: [],
    activeProjectId: null,
    dirtyFileIds: [],
    settings: DEFAULT_SETTINGS,
    saveStatus: 'loading',
    saveError: null,
    isPersistentStorage: false,
  };
}

export function createFallbackWorkspaceState(): WorkspaceState {
  const starter = createStarterProject('python', 'My First Project');
  return {
    hydrated: true,
    projects: [starter.project],
    nodes: starter.nodes,
    activeProjectId: starter.project.id,
    dirtyFileIds: [],
    settings: DEFAULT_SETTINGS,
    saveStatus: 'saved',
    saveError: null,
    isPersistentStorage: false,
  };
}

export function cloneProjectWithFreshIds(
  sourceProject: Project,
  sourceNodes: FileSystemNode[],
  existingProjects: Project[],
): { project: Project; nodes: FileSystemNode[] } {
  const now = Date.now();
  const newProjectId = createId();
  const idMap = new Map<string, string>();

  for (const node of sourceNodes) {
    idMap.set(node.id, createId());
  }

  const clonedNodes: FileSystemNode[] = sourceNodes.map((node) => ({
    ...node,
    id: idMap.get(node.id)!,
    projectId: newProjectId,
    parentId: node.parentId ? (idMap.get(node.parentId) ?? null) : null,
    createdAt: now,
    updatedAt: now,
  }));

  const baseName = `${sourceProject.name} (Copy)`;
  let candidateName = baseName;
  let suffix = 2;
  const existingNames = new Set(existingProjects.map((p) => p.name.trim().toLowerCase()));
  while (existingNames.has(candidateName.toLowerCase())) {
    candidateName = `${sourceProject.name} (Copy ${suffix})`;
    suffix += 1;
  }

  const clonedProject: Project = {
    id: newProjectId,
    name: candidateName,
    defaultLanguage: sourceProject.defaultLanguage,
    activeFileId: sourceProject.activeFileId
      ? (idMap.get(sourceProject.activeFileId) ?? null)
      : null,
    openTabIds: sourceProject.openTabIds
      .map((id) => idMap.get(id))
      .filter((id): id is string => Boolean(id)),
    expandedFolderIds: sourceProject.expandedFolderIds
      .map((id) => idMap.get(id))
      .filter((id): id is string => Boolean(id)),
    createdAt: now,
    updatedAt: now,
  };

  return { project: clonedProject, nodes: clonedNodes };
}

export function workspaceReducer(state: WorkspaceState, action: WorkspaceAction): WorkspaceState {
  const now = Date.now();

  switch (action.type) {
    case 'HYDRATE_WORKSPACE': {
      return {
        ...state,
        hydrated: true,
        projects: action.projects,
        nodes: action.nodes,
        activeProjectId: action.activeProjectId,
        settings: action.settings,
        saveStatus: 'saved',
        saveError: null,
      };
    }

    case 'SET_PERSISTENT_STORAGE': {
      return {
        ...state,
        isPersistentStorage: action.persisted,
      };
    }

    case 'SET_SAVE_STATUS': {
      return {
        ...state,
        saveStatus: action.status,
        saveError: action.error === undefined ? state.saveError : action.error,
      };
    }

    case 'MARK_FILE_SAVED': {
      const nextDirty = state.dirtyFileIds.filter((id) => id !== action.fileId);
      return {
        ...state,
        dirtyFileIds: nextDirty,
        saveStatus:
          nextDirty.length === 0 && action.remainingDirtyCount === 0 ? 'saved' : 'saving',
        saveError: null,
      };
    }

    case 'CREATE_PROJECT': {
      return {
        ...state,
        projects: [action.project, ...state.projects],
        nodes: [...state.nodes, ...action.nodes],
        activeProjectId: action.project.id,
      };
    }

    case 'SELECT_PROJECT': {
      if (!state.projects.some((p) => p.id === action.projectId)) return state;
      return {
        ...state,
        activeProjectId: action.projectId,
      };
    }

    case 'RENAME_PROJECT': {
      const trimmed = action.name.trim();
      if (!trimmed) return state;
      return {
        ...state,
        projects: state.projects.map((p) =>
          p.id === action.projectId ? { ...p, name: trimmed, updatedAt: now } : p,
        ),
      };
    }

    case 'DELETE_PROJECT': {
      const remainingProjects = state.projects.filter((p) => p.id !== action.projectId);
      const removedNodeIds = new Set(
        state.nodes.filter((n) => n.projectId === action.projectId).map((n) => n.id),
      );
      const remainingNodes = state.nodes.filter((n) => n.projectId !== action.projectId);
      const remainingDirty = state.dirtyFileIds.filter((id) => !removedNodeIds.has(id));
      const nextActive =
        state.activeProjectId === action.projectId
          ? (remainingProjects[0]?.id ?? null)
          : state.activeProjectId;

      return {
        ...state,
        projects: remainingProjects,
        nodes: remainingNodes,
        dirtyFileIds: remainingDirty,
        activeProjectId: nextActive,
      };
    }

    case 'SET_PROJECT_LANGUAGE': {
      return {
        ...state,
        projects: state.projects.map((p) =>
          p.id === action.projectId
            ? { ...p, defaultLanguage: action.language, updatedAt: now }
            : p,
        ),
      };
    }

    case 'CREATE_NODE': {
      const { node } = action;
      const updatedProjects = state.projects.map((p) => {
        if (p.id !== node.projectId) return p;

        const nextExpanded = new Set(p.expandedFolderIds);
        if (node.parentId) nextExpanded.add(node.parentId);
        if (node.type === 'folder') nextExpanded.add(node.id);

        if (node.type === 'file') {
          const nextTabs = p.openTabIds.includes(node.id)
            ? p.openTabIds
            : [...p.openTabIds, node.id];
          return {
            ...p,
            openTabIds: nextTabs,
            activeFileId: node.id,
            expandedFolderIds: Array.from(nextExpanded),
            updatedAt: now,
          };
        }

        return {
          ...p,
          expandedFolderIds: Array.from(nextExpanded),
          updatedAt: now,
        };
      });

      return {
        ...state,
        nodes: [...state.nodes, node],
        projects: updatedProjects,
      };
    }

    case 'RENAME_NODE': {
      const trimmed = action.name.trim();
      return {
        ...state,
        nodes: state.nodes.map((n) =>
          n.id === action.nodeId ? { ...n, name: trimmed, updatedAt: now } : n,
        ),
      };
    }

    case 'DELETE_NODE': {
      const target = state.nodes.find((n) => n.id === action.nodeId);
      if (!target) return state;

      const removedIds = new Set(collectDescendantIds(state.nodes, action.nodeId));
      const remainingNodes = state.nodes.filter((n) => !removedIds.has(n.id));
      const remainingDirty = state.dirtyFileIds.filter((id) => !removedIds.has(id));

      const updatedProjects = state.projects.map((p) => {
        if (p.id !== target.projectId) return p;
        const nextTabs = p.openTabIds.filter((id) => !removedIds.has(id));
        const nextExpanded = p.expandedFolderIds.filter((id) => !removedIds.has(id));
        let nextActive = p.activeFileId;

        if (nextActive && removedIds.has(nextActive)) {
          nextActive = nextTabs[nextTabs.length - 1] ?? null;
        }

        return {
          ...p,
          openTabIds: nextTabs,
          activeFileId: nextActive,
          expandedFolderIds: nextExpanded,
          updatedAt: now,
        };
      });

      return {
        ...state,
        nodes: remainingNodes,
        dirtyFileIds: remainingDirty,
        projects: updatedProjects,
      };
    }

    case 'MOVE_NODE': {
      const target = state.nodes.find((n) => n.id === action.nodeId);
      if (!target) return state;

      const updatedProjects = state.projects.map((p) => {
        if (p.id !== target.projectId) return p;
        const expanded = new Set(p.expandedFolderIds);
        if (action.targetParentId) expanded.add(action.targetParentId);
        return {
          ...p,
          expandedFolderIds: Array.from(expanded),
          updatedAt: now,
        };
      });

      return {
        ...state,
        nodes: state.nodes.map((n) =>
          n.id === action.nodeId
            ? { ...n, parentId: action.targetParentId, updatedAt: now }
            : n,
        ),
        projects: updatedProjects,
      };
    }

    case 'OPEN_FILE': {
      const file = state.nodes.find((n) => n.id === action.fileId && n.type === 'file');
      if (!file) return state;

      return {
        ...state,
        projects: state.projects.map((p) => {
          if (p.id !== file.projectId) return p;
          const nextTabs = p.openTabIds.includes(file.id)
            ? p.openTabIds
            : [...p.openTabIds, file.id];
          return {
            ...p,
            openTabIds: nextTabs,
            activeFileId: file.id,
          };
        }),
      };
    }

    case 'CLOSE_TAB': {
      const file = state.nodes.find((n) => n.id === action.fileId);
      const projectId = file?.projectId ?? state.activeProjectId;
      if (!projectId) return state;

      return {
        ...state,
        projects: state.projects.map((p) => {
          if (p.id !== projectId) return p;
          const idx = p.openTabIds.indexOf(action.fileId);
          if (idx === -1) return p;
          const nextTabs = p.openTabIds.filter((id) => id !== action.fileId);
          let nextActive = p.activeFileId;
          if (nextActive === action.fileId) {
            nextActive = nextTabs[idx] ?? nextTabs[idx - 1] ?? null;
          }
          return {
            ...p,
            openTabIds: nextTabs,
            activeFileId: nextActive,
          };
        }),
      };
    }

    case 'SET_ACTIVE_FILE': {
      const file = state.nodes.find((n) => n.id === action.fileId && n.type === 'file');
      if (!file) return state;

      return {
        ...state,
        projects: state.projects.map((p) =>
          p.id === file.projectId ? { ...p, activeFileId: file.id } : p,
        ),
      };
    }

    case 'UPDATE_FILE_CONTENT': {
      const nextDirty = state.dirtyFileIds.includes(action.fileId)
        ? state.dirtyFileIds
        : [...state.dirtyFileIds, action.fileId];

      return {
        ...state,
        nodes: state.nodes.map((n) =>
          n.id === action.fileId && n.type === 'file'
            ? { ...n, content: action.content, updatedAt: action.updatedAt }
            : n,
        ),
        dirtyFileIds: nextDirty,
        saveStatus: 'unsaved',
      };
    }

    case 'SET_FILE_LANGUAGE': {
      return {
        ...state,
        nodes: state.nodes.map((n) =>
          n.id === action.fileId && n.type === 'file'
            ? { ...n, languageOverride: action.language, updatedAt: now }
            : n,
        ),
      };
    }

    case 'TOGGLE_FOLDER': {
      const folder = state.nodes.find((n) => n.id === action.folderId && n.type === 'folder');
      if (!folder) return state;

      return {
        ...state,
        projects: state.projects.map((p) => {
          if (p.id !== folder.projectId) return p;
          const exists = p.expandedFolderIds.includes(folder.id);
          return {
            ...p,
            expandedFolderIds: exists
              ? p.expandedFolderIds.filter((id) => id !== folder.id)
              : [...p.expandedFolderIds, folder.id],
          };
        }),
      };
    }

    case 'UPDATE_SETTINGS': {
      return {
        ...state,
        settings: { ...state.settings, ...action.settings },
      };
    }

    default:
      return state;
  }
}

interface WorkspaceContextValue {
  state: WorkspaceState;
  activeProject: Project | null;
  activeProjectNodes: FileSystemNode[];
  activeFile: FileSystemNode | null;
  openTabs: FileSystemNode[];
  createProject: (name: string, language: LanguageId) => ActionResult<string>;
  duplicateProject: (projectId: string) => ActionResult<string>;
  importProject: (project: Project, nodes: FileSystemNode[]) => ActionResult<string>;
  selectProject: (projectId: string) => void;
  renameProject: (projectId: string, name: string) => ActionResult;
  deleteProject: (projectId: string) => void;
  setProjectLanguage: (projectId: string, language: LanguageId) => void;
  createNode: (
    projectId: string,
    parentId: string | null,
    name: string,
    type: NodeType,
  ) => ActionResult<string>;
  renameNode: (nodeId: string, newName: string) => ActionResult;
  deleteNode: (nodeId: string) => void;
  moveNode: (nodeId: string, targetParentId: string | null) => ActionResult;
  openFile: (fileId: string) => void;
  closeTab: (fileId: string) => void;
  setActiveFile: (fileId: string) => void;
  updateFileContent: (fileId: string, content: string) => void;
  setFileLanguageOverride: (fileId: string, language: LanguageId | undefined) => void;
  toggleFolder: (folderId: string) => void;
  updateSettings: (partial: Partial<EditorSettings>) => void;
  retrySave: () => Promise<void>;
  dismissSaveError: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const AUTOSAVE_DEBOUNCE_MS = 400;

export const WorkspaceProvider: React.FC<{
  children: React.ReactNode;
  database?: CompileXDatabase;
}> = ({ children, database = db }) => {
  const [state, dispatch] = useReducer(workspaceReducer, undefined, createInitialWorkspaceState);
  const stateRef = useRef(state);
  stateRef.current = state;

  const contentTimersRef = useRef<Map<string, number>>(new Map());
  const latestPendingContentRef = useRef<Map<string, { content: string; updatedAt: number }>>(
    new Map(),
  );
  const dbQueueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueueDb = useCallback((task: () => Promise<void>): Promise<void> => {
    const next = dbQueueRef.current.then(task, task);
    dbQueueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const runDbOp = useCallback(
    async (op: () => Promise<void>) => {
      dispatch({ type: 'SET_SAVE_STATUS', status: 'saving', error: null });
      try {
        await enqueueDb(op);
        const stillPending = latestPendingContentRef.current.size > 0;
        dispatch({
          type: 'SET_SAVE_STATUS',
          status: stillPending ? 'saving' : 'saved',
          error: null,
        });
      } catch (error) {
        dispatch({
          type: 'SET_SAVE_STATUS',
          status: 'error',
          error: formatStorageError(error),
        });
      }
    },
    [enqueueDb],
  );

  const flushFileContent = useCallback(
    async (fileId: string) => {
      const pending = latestPendingContentRef.current.get(fileId);
      if (!pending) return;

      dispatch({ type: 'SET_SAVE_STATUS', status: 'saving', error: null });
      try {
        await enqueueDb(() =>
          persistFileContent(fileId, pending.content, pending.updatedAt, database),
        );
        const current = latestPendingContentRef.current.get(fileId);
        if (current && current.updatedAt === pending.updatedAt) {
          latestPendingContentRef.current.delete(fileId);
          dispatch({
            type: 'MARK_FILE_SAVED',
            fileId,
            remainingDirtyCount: latestPendingContentRef.current.size,
          });
        }
      } catch (error) {
        dispatch({
          type: 'SET_SAVE_STATUS',
          status: 'error',
          error: formatStorageError(error),
        });
      }
    },
    [database, enqueueDb],
  );

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const loaded = await loadWorkspaceFromDb(database);
        if (cancelled) return;
        dispatch({
          type: 'HYDRATE_WORKSPACE',
          projects: loaded.projects,
          nodes: loaded.nodes,
          activeProjectId: loaded.activeProjectId,
          settings: loaded.settings,
        });
      } catch (error) {
        if (cancelled) return;
        const fallback = createFallbackWorkspaceState();
        dispatch({
          type: 'HYDRATE_WORKSPACE',
          projects: fallback.projects,
          nodes: fallback.nodes,
          activeProjectId: fallback.activeProjectId,
          settings: fallback.settings,
        });
        dispatch({
          type: 'SET_SAVE_STATUS',
          status: 'error',
          error: formatStorageError(error),
        });
      }

      const storageInfo = await requestPersistentStorage();
      if (!cancelled) {
        dispatch({ type: 'SET_PERSISTENT_STORAGE', persisted: storageInfo.persisted });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [database]);

  useEffect(() => {
    const flushAllPending = () => {
      for (const [fileId, timer] of contentTimersRef.current.entries()) {
        window.clearTimeout(timer);
        contentTimersRef.current.delete(fileId);
        void flushFileContent(fileId);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushAllPending();
      }
    };

    window.addEventListener('beforeunload', flushAllPending);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushAllPending);
      document.removeEventListener('visibilitychange', handleVisibility);
      for (const timer of contentTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
    };
  }, [flushFileContent]);

  const activeProject = useMemo(
    () => state.projects.find((p) => p.id === state.activeProjectId) ?? null,
    [state.projects, state.activeProjectId],
  );

  const activeProjectNodes = useMemo(
    () => (activeProject ? state.nodes.filter((n) => n.projectId === activeProject.id) : []),
    [state.nodes, activeProject],
  );

  const activeFile = useMemo(() => {
    if (!activeProject?.activeFileId) return null;
    return (
      activeProjectNodes.find((n) => n.id === activeProject.activeFileId && n.type === 'file') ??
      null
    );
  }, [activeProject, activeProjectNodes]);

  const openTabs = useMemo(() => {
    if (!activeProject) return [];
    const nodeMap = new Map(activeProjectNodes.map((n) => [n.id, n]));
    return activeProject.openTabIds
      .map((id) => nodeMap.get(id))
      .filter((n): n is FileSystemNode => Boolean(n && n.type === 'file'));
  }, [activeProject, activeProjectNodes]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      state,
      activeProject,
      activeProjectNodes,
      activeFile,
      openTabs,

      createProject: (name, language) => {
        const trimmed = name.trim();
        if (!trimmed) return { ok: false, error: 'Project name cannot be empty.' };
        const { project, nodes } = createStarterProject(language, trimmed);
        dispatch({ type: 'CREATE_PROJECT', project, nodes });
        void runDbOp(() => persistProjectAndNodes(project, nodes, project.id, database));
        return { ok: true, data: project.id };
      },

      duplicateProject: (projectId) => {
        const sourceProject = stateRef.current.projects.find((p) => p.id === projectId);
        if (!sourceProject) return { ok: false, error: 'Project not found.' };
        const sourceNodes = stateRef.current.nodes.filter((n) => n.projectId === projectId);
        const { project, nodes } = cloneProjectWithFreshIds(
          sourceProject,
          sourceNodes,
          stateRef.current.projects,
        );
        dispatch({ type: 'CREATE_PROJECT', project, nodes });
        void runDbOp(() => persistProjectAndNodes(project, nodes, project.id, database));
        return { ok: true, data: project.id };
      },

      importProject: (importedProject, importedNodes) => {
        const existingNames = new Set(
          stateRef.current.projects.map((p) => p.name.trim().toLowerCase()),
        );
        let finalName = importedProject.name.trim() || 'Imported Project';
        let suffix = 2;
        while (existingNames.has(finalName.toLowerCase())) {
          finalName = `${importedProject.name.trim() || 'Imported Project'} (${suffix})`;
          suffix += 1;
        }
        const project: Project = { ...importedProject, name: finalName };
        dispatch({ type: 'CREATE_PROJECT', project, nodes: importedNodes });
        void runDbOp(() => persistProjectAndNodes(project, importedNodes, project.id, database));
        return { ok: true, data: project.id };
      },

      selectProject: (projectId) => {
        if (!stateRef.current.projects.some((p) => p.id === projectId)) return;
        dispatch({ type: 'SELECT_PROJECT', projectId });
        void runDbOp(() => persistMetaPreferences({ activeProjectId: projectId }, database));
      },

      renameProject: (projectId, name) => {
        const trimmed = name.trim();
        if (!trimmed) return { ok: false, error: 'Project name cannot be empty.' };
        const existing = stateRef.current.projects.find((p) => p.id === projectId);
        if (!existing) return { ok: false, error: 'Project not found.' };
        const updated: Project = { ...existing, name: trimmed, updatedAt: Date.now() };
        dispatch({ type: 'RENAME_PROJECT', projectId, name: trimmed });
        void runDbOp(() => persistProjectRecord(updated, database));
        return { ok: true };
      },

      deleteProject: (projectId) => {
        const current = stateRef.current;
        for (const node of current.nodes) {
          if (node.projectId === projectId) {
            const timer = contentTimersRef.current.get(node.id);
            if (timer) window.clearTimeout(timer);
            contentTimersRef.current.delete(node.id);
            latestPendingContentRef.current.delete(node.id);
          }
        }
        const remaining = current.projects.filter((p) => p.id !== projectId);
        const nextActive =
          current.activeProjectId === projectId
            ? (remaining[0]?.id ?? null)
            : current.activeProjectId;

        dispatch({ type: 'DELETE_PROJECT', projectId });
        void runDbOp(() => persistProjectDeletion(projectId, nextActive, database));
      },

      setProjectLanguage: (projectId, language) => {
        const existing = stateRef.current.projects.find((p) => p.id === projectId);
        if (!existing) return;
        const updated: Project = { ...existing, defaultLanguage: language, updatedAt: Date.now() };
        dispatch({ type: 'SET_PROJECT_LANGUAGE', projectId, language });
        void runDbOp(() => persistProjectRecord(updated, database));
      },

      createNode: (projectId, parentId, name, type) => {
        const err = validateNodeName(name);
        if (err) return { ok: false, error: err };

        const trimmed = name.trim();
        if (hasSiblingWithName(stateRef.current.nodes, projectId, parentId, trimmed)) {
          return { ok: false, error: `An item named "${trimmed}" already exists here.` };
        }

        const now = Date.now();
        const node: FileSystemNode = {
          id: createId(),
          projectId,
          parentId,
          name: trimmed,
          type,
          content: type === 'file' ? '' : undefined,
          createdAt: now,
          updatedAt: now,
        };

        const project = stateRef.current.projects.find((p) => p.id === projectId);
        let updatedProject: Project | undefined;
        if (project) {
          const nextExpanded = new Set(project.expandedFolderIds);
          if (parentId) nextExpanded.add(parentId);
          if (type === 'folder') nextExpanded.add(node.id);
          updatedProject = {
            ...project,
            openTabIds:
              type === 'file' ? [...project.openTabIds, node.id] : project.openTabIds,
            activeFileId: type === 'file' ? node.id : project.activeFileId,
            expandedFolderIds: Array.from(nextExpanded),
            updatedAt: now,
          };
        }

        dispatch({ type: 'CREATE_NODE', node });
        void runDbOp(() => persistNodeAndProject(node, updatedProject, database));
        return { ok: true, data: node.id };
      },

      renameNode: (nodeId, newName) => {
        const target = stateRef.current.nodes.find((n) => n.id === nodeId);
        if (!target) return { ok: false, error: 'Item not found.' };

        const err = validateNodeName(newName);
        if (err) return { ok: false, error: err };

        const trimmed = newName.trim();
        if (
          hasSiblingWithName(
            stateRef.current.nodes,
            target.projectId,
            target.parentId,
            trimmed,
            nodeId,
          )
        ) {
          return { ok: false, error: `An item named "${trimmed}" already exists here.` };
        }

        const updatedNode: FileSystemNode = { ...target, name: trimmed, updatedAt: Date.now() };
        dispatch({ type: 'RENAME_NODE', nodeId, name: trimmed });
        void runDbOp(() => persistNodeAndProject(updatedNode, undefined, database));
        return { ok: true };
      },

      deleteNode: (nodeId) => {
        const current = stateRef.current;
        const target = current.nodes.find((n) => n.id === nodeId);
        if (!target) return;

        const removedIds = collectDescendantIds(current.nodes, nodeId);
        for (const id of removedIds) {
          const timer = contentTimersRef.current.get(id);
          if (timer) window.clearTimeout(timer);
          contentTimersRef.current.delete(id);
          latestPendingContentRef.current.delete(id);
        }

        const removedSet = new Set(removedIds);
        const project = current.projects.find((p) => p.id === target.projectId);
        let updatedProject: Project | undefined;
        if (project) {
          const nextTabs = project.openTabIds.filter((id) => !removedSet.has(id));
          const nextExpanded = project.expandedFolderIds.filter((id) => !removedSet.has(id));
          let nextActive = project.activeFileId;
          if (nextActive && removedSet.has(nextActive)) {
            nextActive = nextTabs[nextTabs.length - 1] ?? null;
          }
          updatedProject = {
            ...project,
            openTabIds: nextTabs,
            activeFileId: nextActive,
            expandedFolderIds: nextExpanded,
            updatedAt: Date.now(),
          };
        }

        dispatch({ type: 'DELETE_NODE', nodeId });
        void runDbOp(() => persistNodesDeletion(removedIds, updatedProject, database));
      },

      moveNode: (nodeId, targetParentId) => {
        const current = stateRef.current;
        const target = current.nodes.find((n) => n.id === nodeId);
        if (!target) return { ok: false, error: 'Item not found.' };
        if (target.parentId === targetParentId) return { ok: true };

        if (target.type === 'folder' && isDescendantOrSelf(current.nodes, targetParentId, nodeId)) {
          return { ok: false, error: 'Cannot move a folder into itself or a subfolder.' };
        }

        if (
          hasSiblingWithName(current.nodes, target.projectId, targetParentId, target.name, nodeId)
        ) {
          return {
            ok: false,
            error: `A file or folder named "${target.name}" already exists in the destination.`,
          };
        }

        const now = Date.now();
        const updatedNode: FileSystemNode = {
          ...target,
          parentId: targetParentId,
          updatedAt: now,
        };
        const project = current.projects.find((p) => p.id === target.projectId);
        let updatedProject: Project | undefined;
        if (project) {
          const expanded = new Set(project.expandedFolderIds);
          if (targetParentId) expanded.add(targetParentId);
          updatedProject = {
            ...project,
            expandedFolderIds: Array.from(expanded),
            updatedAt: now,
          };
        }

        dispatch({ type: 'MOVE_NODE', nodeId, targetParentId });
        void runDbOp(() => persistNodeAndProject(updatedNode, updatedProject, database));
        return { ok: true };
      },

      openFile: (fileId) => {
        const current = stateRef.current;
        const file = current.nodes.find((n) => n.id === fileId && n.type === 'file');
        if (!file) return;
        const project = current.projects.find((p) => p.id === file.projectId);
        dispatch({ type: 'OPEN_FILE', fileId });
        if (project) {
          const nextTabs = project.openTabIds.includes(file.id)
            ? project.openTabIds
            : [...project.openTabIds, file.id];
          void runDbOp(() =>
            persistProjectRecord({ ...project, openTabIds: nextTabs, activeFileId: file.id }, database),
          );
        }
      },

      closeTab: (fileId) => {
        const current = stateRef.current;
        const file = current.nodes.find((n) => n.id === fileId);
        const projectId = file?.projectId ?? current.activeProjectId;
        const project = current.projects.find((p) => p.id === projectId);
        dispatch({ type: 'CLOSE_TAB', fileId });
        if (project) {
          const idx = project.openTabIds.indexOf(fileId);
          if (idx !== -1) {
            const nextTabs = project.openTabIds.filter((id) => id !== fileId);
            let nextActive = project.activeFileId;
            if (nextActive === fileId) {
              nextActive = nextTabs[idx] ?? nextTabs[idx - 1] ?? null;
            }
            void runDbOp(() =>
              persistProjectRecord({ ...project, openTabIds: nextTabs, activeFileId: nextActive }, database),
            );
          }
        }
      },

      setActiveFile: (fileId) => {
        const current = stateRef.current;
        const file = current.nodes.find((n) => n.id === fileId && n.type === 'file');
        if (!file) return;
        const project = current.projects.find((p) => p.id === file.projectId);
        dispatch({ type: 'SET_ACTIVE_FILE', fileId });
        if (project) {
          void runDbOp(() =>
            persistProjectRecord({ ...project, activeFileId: file.id }, database),
          );
        }
      },

      updateFileContent: (fileId, content) => {
        const updatedAt = Date.now();
        dispatch({ type: 'UPDATE_FILE_CONTENT', fileId, content, updatedAt });

        latestPendingContentRef.current.set(fileId, { content, updatedAt });
        const existingTimer = contentTimersRef.current.get(fileId);
        if (existingTimer) {
          window.clearTimeout(existingTimer);
        }

        const timer = window.setTimeout(() => {
          contentTimersRef.current.delete(fileId);
          void flushFileContent(fileId);
        }, AUTOSAVE_DEBOUNCE_MS);

        contentTimersRef.current.set(fileId, timer);
      },

      setFileLanguageOverride: (fileId, language) => {
        const target = stateRef.current.nodes.find((n) => n.id === fileId && n.type === 'file');
        if (!target) return;
        const updatedNode: FileSystemNode = {
          ...target,
          languageOverride: language,
          updatedAt: Date.now(),
        };
        dispatch({ type: 'SET_FILE_LANGUAGE', fileId, language });
        void runDbOp(() => persistNodeAndProject(updatedNode, undefined, database));
      },

      toggleFolder: (folderId) => {
        const current = stateRef.current;
        const folder = current.nodes.find((n) => n.id === folderId && n.type === 'folder');
        if (!folder) return;
        const project = current.projects.find((p) => p.id === folder.projectId);
        dispatch({ type: 'TOGGLE_FOLDER', folderId });
        if (project) {
          const exists = project.expandedFolderIds.includes(folder.id);
          const nextExpanded = exists
            ? project.expandedFolderIds.filter((id) => id !== folder.id)
            : [...project.expandedFolderIds, folder.id];
          void runDbOp(() =>
            persistProjectRecord({ ...project, expandedFolderIds: nextExpanded }, database),
          );
        }
      },

      updateSettings: (partial) => {
        const nextSettings = { ...stateRef.current.settings, ...partial };
        dispatch({ type: 'UPDATE_SETTINGS', settings: partial });
        void runDbOp(() => persistMetaPreferences({ settings: nextSettings }, database));
      },

      retrySave: async () => {
        const current = stateRef.current;
        for (const fileId of current.dirtyFileIds) {
          const node = current.nodes.find((n) => n.id === fileId && n.type === 'file');
          if (node) {
            latestPendingContentRef.current.set(fileId, {
              content: node.content ?? '',
              updatedAt: node.updatedAt,
            });
          }
        }
        const ids = Array.from(latestPendingContentRef.current.keys());
        for (const fileId of ids) {
          await flushFileContent(fileId);
        }
        if (ids.length === 0) {
          await runDbOp(async () => {
            await persistMetaPreferences(
              {
                activeProjectId: current.activeProjectId,
                settings: current.settings,
              },
              database,
            );
          });
        }
      },

      dismissSaveError: () => {
        dispatch({
          type: 'SET_SAVE_STATUS',
          status: stateRef.current.dirtyFileIds.length > 0 ? 'unsaved' : 'saved',
          error: null,
        });
      },
    }),
    [state, activeProject, activeProjectNodes, activeFile, openTabs, database, runDbOp, flushFileContent],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}
