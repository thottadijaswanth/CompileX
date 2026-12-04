import type { FileSystemNode, SearchMatch, TreeNode } from '../types/ide';

const INVALID_NAME_CHARS = /[<>:"/\\|?*\x00-\x1F]/;

export function validateNodeName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) {
    return 'Name cannot be empty.';
  }
  if (trimmed === '.' || trimmed === '..') {
    return 'Name cannot be "." or "..".';
  }
  if (INVALID_NAME_CHARS.test(trimmed)) {
    return 'Name contains invalid characters.';
  }
  return null;
}

export function hasSiblingWithName(
  nodes: FileSystemNode[],
  projectId: string,
  parentId: string | null,
  name: string,
  excludeNodeId?: string,
): boolean {
  const normalized = name.trim().toLowerCase();
  return nodes.some(
    (node) =>
      node.projectId === projectId &&
      node.parentId === parentId &&
      node.id !== excludeNodeId &&
      node.name.trim().toLowerCase() === normalized,
  );
}

export function buildFileTree(nodes: FileSystemNode[], projectId: string): TreeNode[] {
  const projectNodes = nodes.filter((n) => n.projectId === projectId);
  const byParent = new Map<string | null, FileSystemNode[]>();

  for (const node of projectNodes) {
    const list = byParent.get(node.parentId) ?? [];
    list.push(node);
    byParent.set(node.parentId, list);
  }

  const sortNodes = (items: FileSystemNode[]): FileSystemNode[] =>
    [...items].sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'folder' ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });

  const attach = (parentId: string | null, prefix: string): TreeNode[] => {
    const children = sortNodes(byParent.get(parentId) ?? []);
    return children.map((node) => {
      const path = prefix ? `${prefix}/${node.name}` : node.name;
      return {
        ...node,
        path,
        children: node.type === 'folder' ? attach(node.id, path) : [],
      };
    });
  };

  return attach(null, '');
}

export function getNodePath(nodes: FileSystemNode[], nodeId: string): string {
  const map = new Map(nodes.map((n) => [n.id, n]));
  const segments: string[] = [];
  let current = map.get(nodeId);
  const visited = new Set<string>();

  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    segments.unshift(current.name);
    current = current.parentId ? map.get(current.parentId) : undefined;
  }

  return segments.join('/');
}

export function collectDescendantIds(nodes: FileSystemNode[], rootId: string): string[] {
  const result: string[] = [rootId];
  const queue: string[] = [rootId];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    for (const node of nodes) {
      if (node.parentId === currentId) {
        result.push(node.id);
        if (node.type === 'folder') {
          queue.push(node.id);
        }
      }
    }
  }

  return result;
}

export function isFolderNonEmpty(nodes: FileSystemNode[], folderId: string): boolean {
  return nodes.some((n) => n.parentId === folderId);
}

export function isDescendantOrSelf(
  nodes: FileSystemNode[],
  candidateParentId: string | null,
  nodeId: string,
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === nodeId) return true;
  const map = new Map(nodes.map((n) => [n.id, n]));
  let current = map.get(candidateParentId);
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    if (current.id === nodeId) return true;
    visited.add(current.id);
    current = current.parentId ? map.get(current.parentId) : undefined;
  }
  return false;
}

export function searchProjectFiles(
  nodes: FileSystemNode[],
  projectId: string,
  query: string,
  maxResults = 120,
): SearchMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const projectFiles = nodes.filter((n) => n.projectId === projectId && n.type === 'file');
  const matches: SearchMatch[] = [];

  for (const file of projectFiles) {
    const content = file.content ?? '';
    const lines = content.split(/\r?\n/);
    const filePath = getNodePath(nodes, file.id);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const colIndex = line.toLowerCase().indexOf(needle);
      if (colIndex !== -1) {
        matches.push({
          fileId: file.id,
          fileName: file.name,
          filePath,
          lineNumber: i + 1,
          column: colIndex + 1,
          lineText: line.trim(),
        });
        if (matches.length >= maxResults) {
          return matches;
        }
      }
    }
  }

  return matches;
}
