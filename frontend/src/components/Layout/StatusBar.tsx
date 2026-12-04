import React from 'react';
import { useWorkspace } from '../../store/workspaceStore';
import type { CursorPosition } from '../../types/ide';
import { LANGUAGES, resolveEffectiveLanguage } from '../../utils/languages';

interface StatusBarProps {
  cursor: CursorPosition;
}

export const StatusBar: React.FC<StatusBarProps> = ({ cursor }) => {
  const { state, activeProject, activeFile } = useWorkspace();

  const langLabel = activeFile
    ? LANGUAGES[
        resolveEffectiveLanguage(
          activeFile.name,
          activeFile.languageOverride,
          activeProject?.defaultLanguage ?? 'python',
        )
      ].label
    : activeProject
      ? LANGUAGES[activeProject.defaultLanguage].label
      : 'None';

  return (
    <footer className="cx-statusbar">
      <div className="cx-statusbar-group">
        <span>{activeProject ? activeProject.name : 'No Active Project'}</span>
        <span>{activeFile ? activeFile.name : 'No file open'}</span>
      </div>

      <div className="cx-statusbar-group">
        {activeFile && (
          <span>
            Ln {cursor.lineNumber}, Col {cursor.column}
          </span>
        )}
        <span>Spaces: {state.settings.tabSize}</span>
        <span>UTF-8</span>
        <span>{langLabel}</span>
        <span style={{ color: 'var(--text-muted)' }}>Built with CheerpJ</span>
      </div>
    </footer>
  );
};
