import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import { searchProjectFiles } from '../../utils/fileTree';

interface SearchPanelProps {
  onSelectMatch?: (fileId: string, lineNumber: number, column: number) => void;
}

export const SearchPanel: React.FC<SearchPanelProps> = ({ onSelectMatch }) => {
  const { activeProject, activeProjectNodes, openFile } = useWorkspace();
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    if (!activeProject || !query.trim()) return [];
    return searchProjectFiles(activeProjectNodes, activeProject.id, query);
  }, [activeProject, activeProjectNodes, query]);

  return (
    <>
      <div className="cx-sidebar-header">
        <span>Search</span>
      </div>
      <div className="cx-panel-section">
        <div style={{ position: 'relative' }}>
          <input
            className="cx-input"
            type="search"
            placeholder="Search in project files..."
            aria-label="Search in project files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {!activeProject ? (
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
            Select a project to search.
          </p>
        ) : query.trim() === '' ? (
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
            Type to search across all files in {activeProject.name}.
          </p>
        ) : matches.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
            No matches found for &ldquo;{query.trim()}&rdquo;.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Search size={12} />
              <span>
                {matches.length} {matches.length === 1 ? 'result' : 'results'}
              </span>
            </div>
            {matches.map((match) => (
              <button
                key={`${match.fileId}:${match.lineNumber}:${match.column}`}
                type="button"
                className="cx-search-result"
                onClick={() => {
                  openFile(match.fileId);
                  onSelectMatch?.(match.fileId, match.lineNumber, match.column);
                }}
              >
                <div className="cx-search-meta">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {match.filePath}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>L{match.lineNumber}</span>
                </div>
                <div className="cx-search-preview">{match.lineText || '(empty line)'}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
};
