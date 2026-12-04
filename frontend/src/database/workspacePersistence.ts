import type { EditorSettings, FileSystemNode, Project } from '../types/ide';
import { createStarterProject } from '../utils/templates';
import { CompileXDatabase, db } from './db';

export const DEFAULT_SETTINGS: EditorSettings = {
  theme: 'dark',
  fontSize: 14,
  tabSize: 4,
  wordWrap: 'off',
  minimap: false,
};

export interface LoadedWorkspace {
  projects: Project[];
  nodes: FileSystemNode[];
  activeProjectId: string | null;
  settings: EditorSettings;
}

export function formatStorageError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') {
      return 'Browser storage quota exceeded. Export projects as ZIP or free up space before continuing.';
    }
    if (error.name === 'InvalidStateError' || error.name === 'UnknownError') {
      return 'IndexedDB storage is unavailable in this browser context (for example private browsing restrictions).';
    }
  }
  if (error instanceof Error && error.message) {
    return `Save failed: ${error.message}`;
  }
  return 'Save failed due to an unexpected browser storage error.';
}

export async function requestPersistentStorage(): Promise<{
  supported: boolean;
  persisted: boolean;
}> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return { supported: false, persisted: false };
  }
  try {
    const already =
      typeof navigator.storage.persisted === 'function'
        ? await navigator.storage.persisted()
        : false;
    if (already) return { supported: true, persisted: true };
    const granted = await navigator.storage.persist();
    return { supported: true, persisted: granted };
  } catch {
    return { supported: true, persisted: false };
  }
}

export async function loadWorkspaceFromDb(
  database: CompileXDatabase = db,
): Promise<LoadedWorkspace> {
  const [existingProjects, existingNodes, meta] = await Promise.all([
    database.projects.orderBy('updatedAt').reverse().toArray(),
    database.nodes.toArray(),
    database.meta.get('workspace_meta'),
  ]);

  if (existingProjects.length === 0 && !meta?.hasInitialized) {
    const starter = createStarterProject('python', 'My First Project');
    const settings = meta?.settings ?? DEFAULT_SETTINGS;

    await database.transaction(
      'rw',
      database.projects,
      database.nodes,
      database.meta,
      async () => {
        await database.projects.put(starter.project);
        await database.nodes.bulkPut(starter.nodes);
        await database.meta.put({
          key: 'workspace_meta',
          activeProjectId: starter.project.id,
          settings,
          hasInitialized: true,
        });
      },
    );

    return {
      projects: [starter.project],
      nodes: starter.nodes,
      activeProjectId: starter.project.id,
      settings,
    };
  }

  const activeValid =
    meta?.activeProjectId &&
    existingProjects.some((p) => p.id === meta.activeProjectId)
      ? meta.activeProjectId
      : (existingProjects[0]?.id ?? null);

  return {
    projects: existingProjects,
    nodes: existingNodes,
    activeProjectId: activeValid,
    settings: meta?.settings ? { ...DEFAULT_SETTINGS, ...meta.settings } : DEFAULT_SETTINGS,
  };
}

export async function persistProjectAndNodes(
  project: Project,
  nodes: FileSystemNode[],
  activeProjectId: string | null,
  database: CompileXDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    database.projects,
    database.nodes,
    database.meta,
    async () => {
      await database.projects.put(project);
      if (nodes.length > 0) {
        await database.nodes.bulkPut(nodes);
      }
      const existingMeta = await database.meta.get('workspace_meta');
      await database.meta.put({
        key: 'workspace_meta',
        activeProjectId,
        settings: existingMeta?.settings ?? DEFAULT_SETTINGS,
        hasInitialized: true,
      });
    },
  );
}

export async function persistProjectRecord(
  project: Project,
  database: CompileXDatabase = db,
): Promise<void> {
  await database.projects.put(project);
}

export async function persistProjectDeletion(
  projectId: string,
  nextActiveProjectId: string | null,
  database: CompileXDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    database.projects,
    database.nodes,
    database.testCases,
    database.meta,
    async () => {
      await database.projects.delete(projectId);
      await database.nodes.where('projectId').equals(projectId).delete();
      await database.testCases.where('projectId').equals(projectId).delete();
      const existingMeta = await database.meta.get('workspace_meta');
      await database.meta.put({
        key: 'workspace_meta',
        activeProjectId: nextActiveProjectId,
        settings: existingMeta?.settings ?? DEFAULT_SETTINGS,
        hasInitialized: true,
      });
    },
  );
}

export async function persistNodeAndProject(
  node: FileSystemNode,
  project: Project | undefined,
  database: CompileXDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.nodes, database.projects, async () => {
    await database.nodes.put(node);
    if (project) {
      await database.projects.put(project);
    }
  });
}

export async function persistNodesDeletion(
  removedIds: string[],
  project: Project | undefined,
  database: CompileXDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.nodes, database.projects, async () => {
    await database.nodes.bulkDelete(removedIds);
    if (project) {
      await database.projects.put(project);
    }
  });
}

export async function persistFileContent(
  fileId: string,
  content: string,
  updatedAt: number,
  database: CompileXDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.nodes, async () => {
    await database.nodes.update(fileId, { content, updatedAt });
  });
}

export async function persistMetaPreferences(
  partial: { activeProjectId?: string | null; settings?: EditorSettings },
  database: CompileXDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.meta, async () => {
    const existing = await database.meta.get('workspace_meta');
    await database.meta.put({
      key: 'workspace_meta',
      activeProjectId:
        partial.activeProjectId !== undefined
          ? partial.activeProjectId
          : (existing?.activeProjectId ?? null),
      settings: partial.settings ?? existing?.settings ?? DEFAULT_SETTINGS,
      hasInitialized: true,
    });
  });
}
