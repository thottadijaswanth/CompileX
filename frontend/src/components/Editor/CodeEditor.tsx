import React, { useEffect, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as monacoNs from 'monaco-editor';
import { FilePlus2, FolderPlus } from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import { getMonacoLanguage } from '../../utils/languages';
import type { CursorPosition } from '../../types/ide';
import { ensureMonacoConfigured } from './monacoSetup';

export interface EditorRevealTarget {
  fileId: string;
  lineNumber: number;
  column: number;
  nonce: number;
}

export interface EditorControlHandle {
  insertText: (text: string) => void;
  triggerAction: (actionId: string) => void;
}

interface CodeEditorProps {
  isMobile: boolean;
  revealTarget: EditorRevealTarget | null;
  onCursorChange: (pos: CursorPosition) => void;
  controlRef: React.MutableRefObject<EditorControlHandle | null>;
  onCreateNewFile?: () => void;
  onCreateNewProject?: () => void;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  isMobile,
  revealTarget,
  onCursorChange,
  controlRef,
  onCreateNewFile,
  onCreateNewProject,
}) => {
  const { state, activeProject, activeFile, updateFileContent } = useWorkspace();
  const editorRef = useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null);
  const [monacoReady, setMonacoReady] = useState(import.meta.env.MODE === 'test');

  useEffect(() => {
    let cancelled = false;
    void ensureMonacoConfigured().then(() => {
      if (!cancelled) setMonacoReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleMount: OnMount = (editor) => {
    editorRef.current = editor;

    editor.onDidChangeCursorPosition((e) => {
      onCursorChange({
        lineNumber: e.position.lineNumber,
        column: e.position.column,
      });
    });

    controlRef.current = {
      insertText: (text: string) => {
        const instance = editorRef.current;
        if (!instance) return;
        const selection = instance.getSelection();
        if (!selection) return;
        instance.executeEdits('mobile-quickbar', [
          {
            range: selection,
            text,
            forceMoveMarkers: true,
          },
        ]);
        instance.focus();
      },
      triggerAction: (actionId: string) => {
        const instance = editorRef.current;
        if (!instance) return;
        instance.focus();
        instance.trigger('mobile-quickbar', actionId, null);
      },
    };
  };

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !revealTarget || !activeFile || revealTarget.fileId !== activeFile.id) {
      return;
    }
    editor.revealPositionInCenter({
      lineNumber: revealTarget.lineNumber,
      column: revealTarget.column,
    });
    editor.setPosition({
      lineNumber: revealTarget.lineNumber,
      column: revealTarget.column,
    });
    editor.focus();
  }, [revealTarget, activeFile]);

  if (!activeProject) {
    return (
      <div className="cx-empty-editor">
        <h3 style={{ margin: 0, color: 'var(--text-primary)' }}>Welcome to CompileX</h3>
        <p style={{ margin: 0, maxWidth: 420 }}>
          Create a new project in C, C++, Java, or Python to start coding.
        </p>
        {onCreateNewProject && (
          <button type="button" className="cx-btn cx-btn-primary" onClick={onCreateNewProject}>
            <FolderPlus size={15} /> Create Project
          </button>
        )}
      </div>
    );
  }

  if (!activeFile) {
    return (
      <div className="cx-empty-editor">
        <h3 style={{ margin: 0, color: 'var(--text-primary)' }}>{activeProject.name}</h3>
        <p style={{ margin: 0, maxWidth: 420 }}>
          Select a file from the Explorer or create a new source file to begin editing.
        </p>
        {onCreateNewFile && (
          <button type="button" className="cx-btn cx-btn-primary" onClick={onCreateNewFile}>
            <FilePlus2 size={15} /> New File
          </button>
        )}
      </div>
    );
  }

  const monacoLanguage = getMonacoLanguage(
    activeFile.name,
    activeFile.languageOverride,
    activeProject.defaultLanguage,
  );

  return (
    <div className="cx-editor-container">
      {!monacoReady ? (
        <div className="cx-empty-editor">Loading editor...</div>
      ) : (
        <Editor
          path={activeFile.id}
          language={monacoLanguage}
          value={activeFile.content ?? ''}
          theme={state.settings.theme === 'dark' ? 'vs-dark' : 'vs'}
          onMount={handleMount}
          onChange={(value) => {
            updateFileContent(activeFile.id, value ?? '');
          }}
          options={{
            fontSize: isMobile ? Math.max(13, state.settings.fontSize) : state.settings.fontSize,
            fontFamily: 'var(--font-mono)',
            tabSize: state.settings.tabSize,
            insertSpaces: true,
            wordWrap: state.settings.wordWrap,
            minimap: { enabled: !isMobile && state.settings.minimap },
            lineNumbers: 'on',
            lineNumbersMinChars: isMobile ? 3 : 4,
            glyphMargin: !isMobile,
            folding: true,
            matchBrackets: 'always',
            autoIndent: 'full',
            automaticLayout: true,
            scrollBeyondLastLine: false,
            smoothScrolling: true,
            contextmenu: true,
            scrollbar: isMobile
              ? { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 }
              : undefined,
            padding: { top: 10, bottom: isMobile ? 18 : 10 },
            renderWhitespace: 'selection',
            bracketPairColorization: { enabled: true },
          }}
        />
      )}
    </div>
  );
};
