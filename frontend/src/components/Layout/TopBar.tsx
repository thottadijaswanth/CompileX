import React from 'react';
import {
  Code2,
  Download,
  ListChecks,
  Menu,
  Moon,
  Play,
  Plus,
  Settings,
  Square,
  Sun,
} from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import { LANGUAGE_LIST, resolveEffectiveLanguage } from '../../utils/languages';
import type { LanguageId, SaveStatus } from '../../types/ide';
import { downloadTextFile } from '../../utils/projectArchive';

interface TopBarProps {
  isMobile: boolean;
  isRunning: boolean;
  isRunningAll: boolean;
  canRun: boolean;
  onRun: () => void;
  onRunAll: () => void;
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
  isRunningAll,
  canRun,
  onRun,
  onRunAll,
  onStop,
  onOpenMobileDrawer,
  onOpenNewProject,
  onOpenSettings,
}) => {
  const {
    state,
    activeProject,
    activeFile,
    selectProject,
    setProjectLanguage,
    setFileLanguageOverride,
    updateSettings,
    retrySave,
  } = useWorkspace();

  const effectiveLanguage: LanguageId = activeFile
    ? resolveEffectiveLanguage(
        activeFile.name,
        activeFile.languageOverride,
        activeProject?.defaultLanguage ?? 'python',
      )
    : (activeProject?.defaultLanguage ?? 'python');

  const handleLanguageChange = (lang: LanguageId) => {
    if (activeProject) {
      setProjectLanguage(activeProject.id, lang);
    }
    if (activeFile) {
      setFileLanguageOverride(activeFile.id, lang);
    }
  };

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
          <span className="cx-brand-mark">
            <Code2 size={15} />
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
        <select
          aria-label="Programming language"
          className="cx-select"
          value={effectiveLanguage}
          onChange={(e) => handleLanguageChange(e.target.value as LanguageId)}
          disabled={!activeProject}
        >
          {LANGUAGE_LIST.map((lang) => (
            <option key={lang.id} value={lang.id}>
              {lang.label}
            </option>
          ))}
        </select>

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
            title="Run program in interactive console"
          >
            <Play size={13} />
            <span>Run</span>
          </button>
        )}

        {!isMobile && (
          <button
            type="button"
            className="cx-btn"
            disabled={!canRun || isRunningAll}
            onClick={onRunAll}
            title="Run all custom test cases"
          >
            <ListChecks size={14} />
            <span>{isRunningAll ? 'Running...' : 'Run All'}</span>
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
