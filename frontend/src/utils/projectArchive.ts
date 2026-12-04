import JSZip from 'jszip';
import type { FileSystemNode, LanguageId, Project } from '../types/ide';
import { createId } from './id';
import { getNodePath, validateNodeName } from './fileTree';
import { detectLanguageFromFilename } from './languages';

const MAX_ZIP_ENTRIES = 500;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 15 * 1024 * 1024; // 15 MB
const METADATA_FILENAME = 'compilex.project.json';

interface ProjectMetadataFile {
  version: number;
  name?: string;
  defaultLanguage?: LanguageId;
}

export interface ZipImportResult {
  project: Project;
  nodes: FileSystemNode[];
  importedFilesCount: number;
  skippedEntries: string[];
}

export function sanitizeArchiveFolderName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '-')
    .replace(/\.+$/g, '');
  return cleaned || 'compilex-project';
}

export function validateArchiveEntryPath(rawPath: string): string[] | null {
  if (!rawPath || rawPath.includes('\0')) return null;
  if (rawPath.startsWith('/') || rawPath.startsWith('\\')) return null;
  if (/^[A-Za-z]:/.test(rawPath)) return null;

  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized) return null;

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return null;
    }
    if (validateNodeName(seg) !== null) {
      return null;
    }
  }
  return segments;
}

function isIgnoredSystemEntry(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, '/');
  return (
    normalized.startsWith('__MACOSX/') ||
    normalized === '__MACOSX' ||
    normalized.endsWith('/.DS_Store') ||
    normalized === '.DS_Store'
  );
}

function inferProjectLanguage(nodes: FileSystemNode[]): LanguageId {
  const counts: Record<LanguageId, number> = { c: 0, cpp: 0, java: 0, python: 0 };
  for (const node of nodes) {
    if (node.type !== 'file') continue;
    const lang = detectLanguageFromFilename(node.name);
    if (lang) counts[lang] += 1;
  }
  const ranked = (Object.entries(counts) as Array<[LanguageId, number]>).sort(
    (a, b) => b[1] - a[1],
  );
  return ranked[0] && ranked[0][1] > 0 ? ranked[0][0] : 'python';
}

export async function buildProjectZipUint8Array(
  project: Project,
  projectNodes: FileSystemNode[],
): Promise<Uint8Array> {
  const zip = new JSZip();

  const metadata: ProjectMetadataFile = {
    version: 1,
    name: project.name,
    defaultLanguage: project.defaultLanguage,
  };
  zip.file(METADATA_FILENAME, JSON.stringify(metadata, null, 2));

  for (const node of projectNodes) {
    const path = getNodePath(projectNodes, node.id);
    if (!path) continue;
    if (node.type === 'folder') {
      zip.folder(path);
    } else {
      zip.file(path, node.content ?? '');
    }
  }

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function buildProjectZipBlob(
  project: Project,
  projectNodes: FileSystemNode[],
): Promise<Blob> {
  const bytes = await buildProjectZipUint8Array(project, projectNodes);
  return new Blob([Uint8Array.from(bytes)], { type: 'application/zip' });
}

export async function buildAllProjectsZipUint8Array(
  projects: Project[],
  allNodes: FileSystemNode[],
): Promise<Uint8Array> {
  const zip = new JSZip();
  const usedNames = new Set<string>();

  for (const project of projects) {
    let baseFolder = sanitizeArchiveFolderName(project.name);
    let suffix = 2;
    while (usedNames.has(baseFolder.toLowerCase())) {
      baseFolder = `${sanitizeArchiveFolderName(project.name)}-${suffix}`;
      suffix += 1;
    }
    usedNames.add(baseFolder.toLowerCase());

    const folder = zip.folder(baseFolder);
    if (!folder) continue;

    const projectNodes = allNodes.filter((n) => n.projectId === project.id);
    folder.file(
      METADATA_FILENAME,
      JSON.stringify(
        {
          version: 1,
          name: project.name,
          defaultLanguage: project.defaultLanguage,
        } satisfies ProjectMetadataFile,
        null,
        2,
      ),
    );

    for (const node of projectNodes) {
      const relPath = getNodePath(projectNodes, node.id);
      if (!relPath) continue;
      if (node.type === 'folder') {
        folder.folder(relPath);
      } else {
        folder.file(relPath, node.content ?? '');
      }
    }
  }

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function buildAllProjectsZipBlob(
  projects: Project[],
  allNodes: FileSystemNode[],
): Promise<Blob> {
  const bytes = await buildAllProjectsZipUint8Array(projects, allNodes);
  return new Blob([Uint8Array.from(bytes)], { type: 'application/zip' });
}

export async function importProjectFromZipData(
  data: ArrayBuffer | Uint8Array | Blob,
  fallbackName = 'Imported Project',
): Promise<ZipImportResult> {
  const zip = await JSZip.loadAsync(data);
  const entryNames = Object.keys(zip.files);

  if (entryNames.length === 0) {
    throw new Error('The uploaded ZIP archive is empty.');
  }
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Archive contains too many entries (limit: ${MAX_ZIP_ENTRIES}).`);
  }

  const now = Date.now();
  const projectId = createId();
  const nodes: FileSystemNode[] = [];
  const folderIdsByPath = new Map<string, string>();
  const skippedEntries: string[] = [];
  let totalBytes = 0;
  let metadata: ProjectMetadataFile | null = null;

  // Strip a single common top-level wrapper folder if every non-ignored entry shares it
  const candidateEntries = entryNames.filter((name) => !isIgnoredSystemEntry(name));
  const validatedPairs: Array<{ rawKey: string; segments: string[]; isDir: boolean }> = [];

  for (const rawKey of candidateEntries) {
    const entry = zip.files[rawKey];
    if (!entry) continue;
    const rawOriginal =
      (entry as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || rawKey;
    if (isIgnoredSystemEntry(rawOriginal)) continue;
    const segments = validateArchiveEntryPath(rawOriginal);
    if (!segments) {
      skippedEntries.push(rawOriginal);
      continue;
    }
    validatedPairs.push({ rawKey, segments, isDir: entry.dir });
  }

  if (validatedPairs.length === 0) {
    throw new Error('No valid files or folders were found in the ZIP archive.');
  }

  const firstSeg = validatedPairs[0]?.segments[0];
  const hasSharedRootFolder =
    Boolean(firstSeg) &&
    validatedPairs.every((item) => item.segments.length > 1 && item.segments[0] === firstSeg);

  const ensureFolder = (segments: string[]): string | null => {
    let parentId: string | null = null;
    let accum = '';
    for (const seg of segments) {
      accum = accum ? `${accum}/${seg}` : seg;
      const existing = folderIdsByPath.get(accum);
      if (existing) {
        parentId = existing;
        continue;
      }
      const folderId = createId();
      folderIdsByPath.set(accum, folderId);
      nodes.push({
        id: folderId,
        projectId,
        parentId,
        name: seg,
        type: 'folder',
        createdAt: now,
        updatedAt: now,
      });
      parentId = folderId;
    }
    return parentId;
  };

  for (const item of validatedPairs) {
    const relSegments = hasSharedRootFolder ? item.segments.slice(1) : item.segments;
    if (relSegments.length === 0) continue;

    if (item.isDir) {
      ensureFolder(relSegments);
      continue;
    }

    const entry = zip.files[item.rawKey];
    if (!entry) continue;

    const bytes = await entry.async('uint8array');
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds the 15 MB uncompressed size limit.');
    }

    const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const fileName = relSegments[relSegments.length - 1]!;

    if (relSegments.length === 1 && fileName === METADATA_FILENAME) {
      try {
        const parsed = JSON.parse(content) as ProjectMetadataFile;
        metadata = parsed;
      } catch {
        skippedEntries.push(item.rawKey);
      }
      continue;
    }

    const parentSegments = relSegments.slice(0, -1);
    const parentId = ensureFolder(parentSegments);

    nodes.push({
      id: createId(),
      projectId,
      parentId,
      name: fileName,
      type: 'file',
      content,
      createdAt: now,
      updatedAt: now,
    });
  }

  const fileNodes = nodes.filter((n) => n.type === 'file');
  if (fileNodes.length === 0) {
    throw new Error('Archive contained no importable source files.');
  }

  const validLangs: LanguageId[] = ['c', 'cpp', 'java', 'python'];
  const defaultLanguage =
    metadata?.defaultLanguage && validLangs.includes(metadata.defaultLanguage)
      ? metadata.defaultLanguage
      : inferProjectLanguage(nodes);

  const projectName =
    metadata?.name?.trim() ||
    (hasSharedRootFolder && firstSeg ? firstSeg : fallbackName.replace(/\.zip$/i, '').trim()) ||
    'Imported Project';

  const preferredEntry =
    fileNodes.find((f) => /^main\.(c|cpp|py)$/i.test(f.name) || f.name === 'Main.java') ??
    fileNodes[0]!;

  const project: Project = {
    id: projectId,
    name: projectName,
    defaultLanguage,
    activeFileId: preferredEntry.id,
    openTabIds: [preferredEntry.id],
    expandedFolderIds: Array.from(folderIdsByPath.values()),
    createdAt: now,
    updatedAt: now,
  };

  return {
    project,
    nodes,
    importedFilesCount: fileNodes.length,
    skippedEntries,
  };
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  triggerBrowserDownload(blob, filename);
}
