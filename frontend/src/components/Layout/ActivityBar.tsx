import React from 'react';
import {
  Files,
  FolderKanban,
  ListChecks,
  PlayCircle,
  Search,
  Settings,
  Terminal,
} from 'lucide-react';
import type { BottomPanelTab, SidebarSection } from '../../types/ide';

interface ActivityBarProps {
  activeSection: SidebarSection;
  sidebarOpen: boolean;
  activeBottomTab: BottomPanelTab;
  bottomCollapsed: boolean;
  onSelectSection: (section: SidebarSection) => void;
  onOpenBottomTab: (tab: BottomPanelTab) => void;
  onOpenSettings: () => void;
}

export const ActivityBar: React.FC<ActivityBarProps> = ({
  activeSection,
  sidebarOpen,
  activeBottomTab,
  bottomCollapsed,
  onSelectSection,
  onOpenBottomTab,
  onOpenSettings,
}) => {
  const sidebarItems: Array<{
    id: Exclude<SidebarSection, 'settings'>;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'explorer', label: 'Explorer (Ctrl+B)', icon: <Files size={19} /> },
    { id: 'search', label: 'Search (Ctrl+Shift+F)', icon: <Search size={19} /> },
    { id: 'projects', label: 'Projects', icon: <FolderKanban size={19} /> },
  ];

  const toolItems: Array<{
    id: BottomPanelTab;
    label: string;
    title: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'console',
      label: 'Run Console',
      title: 'Run (Open Console)',
      icon: <PlayCircle size={19} />,
    },
    {
      id: 'testcases',
      label: 'Test Cases',
      title: 'Test Cases',
      icon: <ListChecks size={19} />,
    },
    {
      id: 'terminal',
      label: 'Terminal',
      title: 'Terminal',
      icon: <Terminal size={19} />,
    },
  ];

  return (
    <aside className="cx-activitybar" aria-label="Workspace Activity Bar">
      <div className="cx-activity-group">
        {sidebarItems.map((item) => {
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
        {toolItems.map((item) => {
          const isActive = !bottomCollapsed && activeBottomTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`cx-activity-btn ${isActive ? 'active' : ''}`}
              title={item.title}
              aria-label={item.label}
              aria-pressed={isActive}
              onClick={() => onOpenBottomTab(item.id)}
            >
              {item.icon}
            </button>
          );
        })}

        <div className="cx-activity-divider" aria-hidden="true" />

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
