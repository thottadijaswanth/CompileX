import React from 'react';
import { Code2, Files, ListChecks, Terminal, TerminalSquare } from 'lucide-react';
import type { MobileViewTab } from '../../types/ide';

interface MobileNavBarProps {
  activeView: MobileViewTab;
  drawerOpen: boolean;
  onOpenDrawer: () => void;
  onSelectView: (view: MobileViewTab) => void;
}

export const MobileNavBar: React.FC<MobileNavBarProps> = ({
  activeView,
  drawerOpen,
  onOpenDrawer,
  onSelectView,
}) => {
  return (
    <nav className="cx-mobile-nav" aria-label="Mobile workspace navigation">
      <button
        type="button"
        className={`cx-mobile-nav-btn ${drawerOpen ? 'active' : ''}`}
        onClick={onOpenDrawer}
      >
        <Files size={18} />
        <span>Files</span>
      </button>

      <button
        type="button"
        className={`cx-mobile-nav-btn ${!drawerOpen && activeView === 'editor' ? 'active' : ''}`}
        onClick={() => onSelectView('editor')}
      >
        <Code2 size={18} />
        <span>Editor</span>
      </button>

      <button
        type="button"
        className={`cx-mobile-nav-btn ${!drawerOpen && activeView === 'console' ? 'active' : ''}`}
        onClick={() => onSelectView('console')}
      >
        <Terminal size={18} />
        <span>Console</span>
      </button>

      <button
        type="button"
        className={`cx-mobile-nav-btn ${!drawerOpen && activeView === 'testcases' ? 'active' : ''}`}
        onClick={() => onSelectView('testcases')}
      >
        <ListChecks size={18} />
        <span>Tests</span>
      </button>

      <button
        type="button"
        className={`cx-mobile-nav-btn ${!drawerOpen && activeView === 'terminal' ? 'active' : ''}`}
        onClick={() => onSelectView('terminal')}
      >
        <TerminalSquare size={18} />
        <span>Terminal</span>
      </button>
    </nav>
  );
};
