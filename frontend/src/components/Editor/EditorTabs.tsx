import React from 'react';
import { FileCode2, X } from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';

export const EditorTabs: React.FC = () => {
  const { state, activeFile, openTabs, setActiveFile, closeTab } = useWorkspace();
  const dirtySet = new Set(state.dirtyFileIds);

  if (openTabs.length === 0) {
    return null;
  }

  return (
    <div className="cx-tabs" role="tablist" aria-label="Open files">
      {openTabs.map((file) => {
        const isActive = activeFile?.id === file.id;
        const isDirty = dirtySet.has(file.id);

        return (
          <div
            key={file.id}
            role="tab"
            aria-selected={isActive}
            tabIndex={0}
            className={`cx-tab ${isActive ? 'active' : ''}`}
            onClick={() => setActiveFile(file.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setActiveFile(file.id);
              }
            }}
          >
            <FileCode2 size={14} style={{ flexShrink: 0, color: 'var(--accent)' }} />
            <span className="cx-tab-name">{file.name}</span>
            {isDirty && <span className="cx-tab-dirty" title="Modified in session" />}
            <button
              type="button"
              className="cx-tab-close"
              title={`Close ${file.name}`}
              aria-label={`Close ${file.name}`}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(file.id);
              }}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
