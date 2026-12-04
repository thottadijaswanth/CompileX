import React, { useEffect, useState } from 'react';
import { Files, FolderKanban, Search, X } from 'lucide-react';
import { ExplorerPanel } from '../Explorer/ExplorerPanel';
import { SearchPanel } from '../Explorer/SearchPanel';
import { ProjectsPanel } from '../Explorer/ProjectsPanel';

export type MobileDrawerTab = 'explorer' | 'search' | 'projects';

interface MobileDrawerProps {
  open: boolean;
  initialTab?: MobileDrawerTab;
  onClose: () => void;
  onFileOpened?: () => void;
  onSelectSearchMatch: (fileId: string, lineNumber: number, column: number) => void;
}

export const MobileDrawer: React.FC<MobileDrawerProps> = ({
  open,
  initialTab = 'explorer',
  onClose,
  onFileOpened,
  onSelectSearchMatch,
}) => {
  const [tab, setTab] = useState<MobileDrawerTab>(initialTab);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  if (!open) return null;

  return (
    <div
      className="cx-mobile-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Mobile workspace drawer"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cx-mobile-drawer">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 10px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className={`cx-panel-tab ${tab === 'explorer' ? 'active' : ''}`}
              onClick={() => setTab('explorer')}
            >
              <Files size={14} /> Files
            </button>
            <button
              type="button"
              className={`cx-panel-tab ${tab === 'search' ? 'active' : ''}`}
              onClick={() => setTab('search')}
            >
              <Search size={14} /> Search
            </button>
            <button
              type="button"
              className={`cx-panel-tab ${tab === 'projects' ? 'active' : ''}`}
              onClick={() => setTab('projects')}
            >
              <FolderKanban size={14} /> Projects
            </button>
          </div>

          <button type="button" className="cx-icon-btn" onClick={onClose} aria-label="Close drawer">
            <X size={16} />
          </button>
        </div>

        {tab === 'explorer' && (
          <ExplorerPanel
            onFileOpened={() => {
              onClose();
              onFileOpened?.();
            }}
          />
        )}
        {tab === 'search' && (
          <SearchPanel
            onSelectMatch={(fileId, line, col) => {
              onSelectSearchMatch(fileId, line, col);
              onClose();
            }}
          />
        )}
        {tab === 'projects' && <ProjectsPanel />}
      </div>
    </div>
  );
};
