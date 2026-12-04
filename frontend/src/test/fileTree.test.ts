import { describe, expect, it } from 'vitest';
import type { FileSystemNode } from '../types/ide';
import {
  buildFileTree,
  collectDescendantIds,
  getNodePath,
  hasSiblingWithName,
  isDescendantOrSelf,
  isFolderNonEmpty,
  searchProjectFiles,
  validateNodeName,
} from '../utils/fileTree';

const now = 1_700_000_000_000;

function makeNode(
  partial: Partial<FileSystemNode> & Pick<FileSystemNode, 'id' | 'name' | 'type'>,
): FileSystemNode {
  return {
    projectId: 'p1',
    parentId: null,
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

describe('fileTree utilities', () => {
  it('validates node names against invalid characters and empty values', () => {
    expect(validateNodeName('')).not.toBeNull();
    expect(validateNodeName('   ')).not.toBeNull();
    expect(validateNodeName('.')).not.toBeNull();
    expect(validateNodeName('..')).not.toBeNull();
    expect(validateNodeName('a/b.c')).not.toBeNull();
    expect(validateNodeName('main.cpp')).toBeNull();
  });

  it('builds a sorted tree with folders before files', () => {
    const nodes: FileSystemNode[] = [
      makeNode({ id: 'f1', name: 'zebra.py', type: 'file' }),
      makeNode({ id: 'd1', name: 'src', type: 'folder' }),
      makeNode({ id: 'f2', name: 'alpha.py', type: 'file' }),
      makeNode({ id: 'f3', name: 'helper.py', type: 'file', parentId: 'd1' }),
    ];

    const tree = buildFileTree(nodes, 'p1');
    expect(tree.map((n) => n.name)).toEqual(['src', 'alpha.py', 'zebra.py']);
    expect(tree[0]?.children.map((c) => c.path)).toEqual(['src/helper.py']);
  });

  it('detects sibling collisions, descendants, and non-empty folders', () => {
    const nodes: FileSystemNode[] = [
      makeNode({ id: 'd1', name: 'src', type: 'folder' }),
      makeNode({ id: 'd2', name: 'nested', type: 'folder', parentId: 'd1' }),
      makeNode({ id: 'f1', name: 'Main.java', type: 'file', parentId: 'd2' }),
    ];

    expect(hasSiblingWithName(nodes, 'p1', null, 'SRC')).toBe(true);
    expect(hasSiblingWithName(nodes, 'p1', null, 'SRC', 'd1')).toBe(false);
    expect(isFolderNonEmpty(nodes, 'd1')).toBe(true);
    expect(isDescendantOrSelf(nodes, 'd2', 'd1')).toBe(true);
    expect(isDescendantOrSelf(nodes, null, 'd1')).toBe(false);
    expect(collectDescendantIds(nodes, 'd1').sort()).toEqual(['d1', 'd2', 'f1']);
    expect(getNodePath(nodes, 'f1')).toBe('src/nested/Main.java');
  });

  it('searches across project files with line numbers and paths', () => {
    const nodes: FileSystemNode[] = [
      makeNode({ id: 'd1', name: 'utils', type: 'folder' }),
      makeNode({
        id: 'f1',
        name: 'main.py',
        type: 'file',
        content: 'print("hello")\nvalue = 42',
      }),
      makeNode({
        id: 'f2',
        name: 'math.py',
        type: 'file',
        parentId: 'd1',
        content: 'def double(x):\n    return x * 2',
      }),
    ];

    const matches = searchProjectFiles(nodes, 'p1', 'VALUE');
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      fileId: 'f1',
      filePath: 'main.py',
      lineNumber: 2,
    });
  });
});
