import React from 'react';
import {
  Bug,
  FolderOpen,
  History,
  ListChecks,
  MonitorPlay,
  MoreHorizontal,
  TerminalSquare,
} from 'lucide-react';
import type { MobileViewTab } from '../../types/ide';

interface MobileNavBarProps {
  activeView: MobileViewTab;
  drawerOpen: boolean;
  moreOpen: boolean;
  onOpenDrawer: () => void;
  onSelectView: (view: MobileViewTab) => void;
  onOpenMore: () => void;
}

export const MobileNavBar: React.FC<MobileNavBarProps> = ({
  activeView,
  drawerOpen,
  moreOpen,
  onOpenDrawer,
  onSelectView,
  onOpenMore,
}) => {
  const toggleOrSelect = (view: Exclude<MobileViewTab, 'editor'>) => {
    if (!drawerOpen && !moreOpen && activeView === view) {
      onSelectView('editor');
    } else {
      onSelectView(view);
    }
  };

  const items: Array<{
    id: string;
    label: string;
    active: boolean;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    {
      id: 'files',
      label: 'Files',
      active: drawerOpen,
      icon: <FolderOpen size={18} />,
      onClick: onOpenDrawer,
    },
    {
      id: 'console',
      label: 'Console',
      active: !drawerOpen && !moreOpen && activeView === 'console',
      icon: <MonitorPlay size={18} />,
      onClick: () => toggleOrSelect('console'),
    },
    {
      id: 'debug',
      label: 'Debug',
      active: !drawerOpen && !moreOpen && activeView === 'debug',
      icon: <Bug size={18} />,
      onClick: () => toggleOrSelect('debug'),
    },
    {
      id: 'terminal',
      label: 'Terminal',
      active: !drawerOpen && !moreOpen && activeView === 'terminal',
      icon: <TerminalSquare size={18} />,
      onClick: () => toggleOrSelect('terminal'),
    },
    {
      id: 'testcases',
      label: 'Test Cases',
      active: !drawerOpen && !moreOpen && activeView === 'testcases',
      icon: <ListChecks size={18} />,
      onClick: () => toggleOrSelect('testcases'),
    },
    {
      id: 'history',
      label: 'History',
      active: !drawerOpen && !moreOpen && activeView === 'history',
      icon: <History size={18} />,
      onClick: () => toggleOrSelect('history'),
    },
    {
      id: 'more',
      label: 'More',
      active: moreOpen,
      icon: <MoreHorizontal size={18} />,
      onClick: onOpenMore,
    },
  ];

  return (
    <div className="cx-mobile-dock-wrap">
      <nav className="cx-mobile-dock" aria-label="Mobile workspace navigation">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`cx-mobile-dock-btn ${item.active ? 'active' : ''}`}
            aria-label={item.label}
            title={item.label}
            aria-pressed={item.active}
            onClick={item.onClick}
          >
            {item.icon}
          </button>
        ))}
      </nav>
    </div>
  );
};
