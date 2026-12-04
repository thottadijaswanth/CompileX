import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createStarterProject } from '../utils/templates';
import {
  buildAllProjectsZipUint8Array,
  buildProjectZipUint8Array,
  importProjectFromZipData,
  validateArchiveEntryPath,
} from '../utils/projectArchive';

function replaceAsciiInBytes(
  source: Uint8Array,
  search: string,
  replacement: string,
): Uint8Array {
  if (search.length !== replacement.length) {
    throw new Error('Search and replacement must have identical byte length');
  }
  const out = new Uint8Array(source);
  const searchBytes = new TextEncoder().encode(search);
  const replaceBytes = new TextEncoder().encode(replacement);

  for (let i = 0; i <= out.length - searchBytes.length; i += 1) {
    let match = true;
    for (let j = 0; j < searchBytes.length; j += 1) {
      if (out[i + j] !== searchBytes[j]) {
        match = false;
        break;
      }
    }
    if (match) {
      for (let j = 0; j < replaceBytes.length; j += 1) {
        out[i + j] = replaceBytes[j]!;
      }
    }
  }
  return out;
}

describe('projectArchive ZIP export/import and security', () => {
  it('round-trips a project with nested folders and metadata', async () => {
    const { project, nodes } = createStarterProject('cpp', 'Graph Algorithms');
    const bytes = await buildProjectZipUint8Array(project, nodes);

    const imported = await importProjectFromZipData(bytes, 'fallback.zip');

    expect(imported.project.name).toBe('Graph Algorithms');
    expect(imported.project.defaultLanguage).toBe('cpp');
    expect(imported.importedFilesCount).toBe(2);
    expect(imported.skippedEntries).toHaveLength(0);
    expect(imported.nodes.some((n) => n.type === 'folder' && n.name === 'include')).toBe(true);
    expect(imported.nodes.some((n) => n.type === 'file' && n.name === 'math_utils.hpp')).toBe(
      true,
    );
  });

  it('rejects path traversal and unsafe archive paths', async () => {
    expect(validateArchiveEntryPath('../secret.txt')).toBeNull();
    expect(validateArchiveEntryPath('src/../../etc/passwd')).toBeNull();
    expect(validateArchiveEntryPath('/absolute/path.py')).toBeNull();
    expect(validateArchiveEntryPath('C:\\Windows\\evil.py')).toBeNull();
    expect(validateArchiveEntryPath('src/valid.py')).toEqual(['src', 'valid.py']);

    // Build a raw ZIP archive containing a real "../escape.py" entry
    const zip = new JSZip();
    zip.file('aa/escape.py', 'print("bad")');
    zip.file('safe.py', 'print("ok")');
    const cleanBytes = await zip.generateAsync({ type: 'uint8array' });
    const maliciousBytes = replaceAsciiInBytes(cleanBytes, 'aa/escape.py', '../escape.py');

    const imported = await importProjectFromZipData(maliciousBytes, 'Archive.zip');
    expect(imported.importedFilesCount).toBe(1);
    expect(imported.skippedEntries).toContain('../escape.py');
    expect(imported.nodes.some((n) => n.name === 'safe.py')).toBe(true);
    expect(imported.nodes.some((n) => n.name === 'escape.py')).toBe(false);
  });

  it('exports all projects into a single backup archive', async () => {
    const p1 = createStarterProject('c', 'One');
    const p2 = createStarterProject('java', 'Two');
    const bytes = await buildAllProjectsZipUint8Array(
      [p1.project, p2.project],
      [...p1.nodes, ...p2.nodes],
    );
    const zip = await JSZip.loadAsync(bytes);
    const keys = Object.keys(zip.files);

    expect(keys.some((k) => k.startsWith('One/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('Two/'))).toBe(true);
  });
});
