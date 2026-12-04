import React from 'react';
import {
  Download,
  FileCode2,
  Menu,
  Moon,
  Play,
  Plus,
  Settings,
  Square,
  Sun,
} from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import type { SaveStatus } from '../../types/ide';
import { getNodePath } from '../../utils/fileTree';
import { downloadTextFile } from '../../utils/projectArchive';

interface TopBarProps {
  isMobile: boolean;
  isRunning: boolean;
  canRun: boolean;
  onRun: () => void;
  onStop: () => void;
  onOpenMobileDrawer: () => void;
  onOpenNewProject: () => void;
  onOpenSettings: () => void;
}

const SAVE_STATUS_LABELS: Record<SaveStatus, string> = {
  loading: 'Loading...',
  saving: 'Saving...',
  saved: 'Saved',
  unsaved: 'Unsaved',
  error: 'Save failed',
};

export const TopBar: React.FC<TopBarProps> = ({
  isMobile,
  isRunning,
  canRun,
  onRun,
  onStop,
  onOpenMobileDrawer,
  onOpenNewProject,
  onOpenSettings,
}) => {
  const {
    state,
    activeProject,
    activeProjectNodes,
    activeFile,
    selectProject,
    updateSettings,
    retrySave,
  } = useWorkspace();

  const activeFilePath = activeFile
    ? getNodePath(activeProjectNodes, activeFile.id) || activeFile.name
    : '';

  const toggleTheme = () => {
    updateSettings({ theme: state.settings.theme === 'dark' ? 'light' : 'dark' });
  };

  const dotClass =
    state.saveStatus === 'saved'
      ? 'saved'
      : state.saveStatus === 'error'
        ? 'error'
        : '';

  return (
    <header className="cx-topbar">
      <div className="cx-topbar-left">
        {isMobile && (
          <button
            type="button"
            className="cx-icon-btn"
            aria-label="Open project explorer"
            onClick={onOpenMobileDrawer}
          >
            <Menu size={18} />
          </button>
        )}

        <div className="cx-brand">
          <span className="cx-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="22" height="22" fill="none">
              <rect width="32" height="32" rx="6" fill="#18181b" />
              <rect
                x="1"
                y="1"
                width="30"
                height="30"
                rx="5"
                stroke="#3b82f6"
                strokeOpacity="0.45"
              />
              <path
                d="M10.5 11L6.5 16L10.5 21"
                stroke="#38bdf8"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M21.5 11L25.5 16L21.5 21"
                stroke="#38bdf8"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M18 9.5L14 22.5"
                stroke="#e4e4e7"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <span>CompileX</span>
        </div>

        {!isMobile && (
          <>
            <span style={{ color: 'var(--border-strong)' }}>/</span>
            <select
              aria-label="Project selector"
              className="cx-select"
              value={activeProject?.id ?? ''}
              onChange={(e) => {
                if (e.target.value) selectProject(e.target.value);
              }}
              disabled={state.projects.length === 0}
            >
              {state.projects.length === 0 ? (
                <option value="">No projects</option>
              ) : (
                state.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              className="cx-icon-btn"
              title="New Project"
              aria-label="New Project"
              onClick={onOpenNewProject}
            >
              <Plus size={15} />
            </button>
          </>
        )}
      </div>

      <div className="cx-topbar-center">
        <div
          className={`cx-active-file-pill ${activeFile ? '' : 'empty'}`}
          data-testid="active-run-filename"
          title={activeFile ? activeFilePath : 'No file selected'}
        >
          <FileCode2 size={13} style={{ flexShrink: 0, color: 'var(--accent)' }} />
          <span className="cx-active-file-name">
            {activeFile ? activeFile.name : 'No file selected'}
          </span>
        </div>

        {isRunning ? (
          <button
            type="button"
            className="cx-btn cx-btn-danger"
            onClick={onStop}
            title="Stop execution"
          >
            <Square size={12} />
            <span>Stop</span>
          </button>
        ) : (
          <button
            type="button"
            className="cx-btn cx-btn-primary"
            disabled={!canRun}
            onClick={onRun}
            title={
              activeFile
                ? `Run ${activeFilePath}`
                : 'Select or open a file before running'
            }
          >
            <Play size={13} />
            <span>Run</span>
          </button>
        )}
      </div>

      <div className="cx-topbar-right">
        {!isMobile && (
          <button
            type="button"
            className="cx-status-pill"
            onClick={() => {
              if (state.saveStatus === 'error' || state.saveStatus === 'unsaved') {
                void retrySave();
              }
            }}
            title={
              state.saveError
                ? `${state.saveError} Click to retry.`
                : state.isPersistentStorage
                  ? 'All projects are saved automatically in persistent browser IndexedDB storage.'
                  : 'All projects are saved automatically in local browser IndexedDB storage.'
            }
          >
            <span className={`cx-status-dot ${dotClass}`} />
            <span>{SAVE_STATUS_LABELS[state.saveStatus]}</span>
          </button>
        )}

        {activeFile && (
          <button
            type="button"
            className="cx-icon-btn"
            title={`Download ${activeFile.name}`}
            aria-label={`Download ${activeFile.name}`}
            onClick={() => downloadTextFile(activeFile.name, activeFile.content ?? '')}
          >
            <Download size={16} />
          </button>
        )}

        <button
          type="button"
          className="cx-icon-btn"
          title={`Switch to ${state.settings.theme === 'dark' ? 'Light' : 'Dark'} theme`}
          aria-label="Toggle theme"
          onClick={toggleTheme}
        >
          {state.settings.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        <button
          type="button"
          className="cx-icon-btn"
          title="Workspace Settings"
          aria-label="Workspace Settings"
          onClick={onOpenSettings}
        >
          <Settings size={16} />
        </button>
      </div>
    </header>
  );
};
