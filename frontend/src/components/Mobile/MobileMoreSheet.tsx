import React from 'react';
import {
  Archive,
  Code2,
  Download,
  FilePlus2,
  FolderKanban,
  FolderPlus,
  Moon,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../../types/ide';

interface MobileMoreSheetProps {
  open: boolean;
  theme: ThemeMode;
  hasActiveFile: boolean;
  activeFileName?: string;
  hasActiveProject: boolean;
  onClose: () => void;
  onOpenEditor: () => void;
  onOpenSearch: () => void;
  onOpenProjects: () => void;
  onNewFile: () => void;
  onNewProject: () => void;
  onDownloadFile: () => void;
  onExportProjectZip: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

export const MobileMoreSheet: React.FC<MobileMoreSheetProps> = ({
  open,
  theme,
  hasActiveFile,
  activeFileName,
  hasActiveProject,
  onClose,
  onOpenEditor,
  onOpenSearch,
  onOpenProjects,
  onNewFile,
  onNewProject,
  onDownloadFile,
  onExportProjectZip,
  onToggleTheme,
  onOpenSettings,
}) => {
  if (!open) return null;

  const actions: Array<{
    label: string;
    icon: React.ReactNode;
    disabled?: boolean;
    onClick: () => void;
  }> = [
    {
      label: 'Code Editor',
      icon: <Code2 size={16} />,
      onClick: () => {
        onOpenEditor();
        onClose();
      },
    },
    {
      label: 'Search in Files',
      icon: <Search size={16} />,
      onClick: () => {
        onOpenSearch();
        onClose();
      },
    },
    {
      label: 'Projects & Backup',
      icon: <FolderKanban size={16} />,
      onClick: () => {
        onOpenProjects();
        onClose();
      },
    },
    {
      label: 'New File',
      icon: <FilePlus2 size={16} />,
      disabled: !hasActiveProject,
      onClick: () => {
        onClose();
        onNewFile();
      },
    },
    {
      label: 'New Project',
      icon: <FolderPlus size={16} />,
      onClick: () => {
        onClose();
        onNewProject();
      },
    },
    {
      label: activeFileName ? `Download ${activeFileName}` : 'Download Active File',
      icon: <Download size={16} />,
      disabled: !hasActiveFile,
      onClick: () => {
        onDownloadFile();
        onClose();
      },
    },
    {
      label: 'Export Project ZIP',
      icon: <Archive size={16} />,
      disabled: !hasActiveProject,
      onClick: () => {
        onExportProjectZip();
        onClose();
      },
    },
    {
      label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
      icon: theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />,
      onClick: () => {
        onToggleTheme();
        onClose();
      },
    },
    {
      label: 'Workspace Settings',
      icon: <Settings size={16} />,
      onClick: () => {
        onClose();
        onOpenSettings();
      },
    },
  ];

  return (
    <div
      className="cx-mobile-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="More workspace options"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cx-mobile-sheet">
        <div className="cx-mobile-sheet-head">
          <span>Workspace Actions</span>
          <button type="button" className="cx-icon-btn" aria-label="Close menu" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="cx-mobile-sheet-grid">
          {actions.map((item) => (
            <button
              key={item.label}
              type="button"
              className="cx-mobile-sheet-item"
              disabled={item.disabled}
              onClick={item.onClick}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
