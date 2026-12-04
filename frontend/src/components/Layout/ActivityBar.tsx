import React from 'react';
import { Files, FolderKanban, Search, Settings } from 'lucide-react';
import type { SidebarSection } from '../../types/ide';

interface ActivityBarProps {
  activeSection: SidebarSection;
  sidebarOpen: boolean;
  onSelectSection: (section: SidebarSection) => void;
  onOpenSettings: () => void;
}

export const ActivityBar: React.FC<ActivityBarProps> = ({
  activeSection,
  sidebarOpen,
  onSelectSection,
  onOpenSettings,
}) => {
  const items: Array<{ id: Exclude<SidebarSection, 'settings'>; label: string; icon: React.ReactNode }> = [
    { id: 'explorer', label: 'Explorer (Ctrl+B)', icon: <Files size={19} /> },
    { id: 'search', label: 'Search (Ctrl+Shift+F)', icon: <Search size={19} /> },
    { id: 'projects', label: 'Projects', icon: <FolderKanban size={19} /> },
  ];

  return (
    <aside className="cx-activitybar" aria-label="Workspace Activity Bar">
      <div className="cx-activity-group">
        {items.map((item) => {
          const isActive = sidebarOpen && activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`cx-activity-btn ${isActive ? 'active' : ''}`}
              title={item.label}
              aria-label={item.label}
              aria-pressed={isActive}
              onClick={() => onSelectSection(item.id)}
            >
              {item.icon}
            </button>
          );
        })}
      </div>

      <div className="cx-activity-group">
        <button
          type="button"
          className="cx-activity-btn"
          title="Settings"
          aria-label="Settings"
          onClick={onOpenSettings}
        >
          <Settings size={19} />
        </button>
      </div>
    </aside>
  );
};
