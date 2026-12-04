import React from 'react';
import type { EditorControlHandle } from '../Editor/CodeEditor';

interface MobileQuickBarProps {
  editorControlRef: React.MutableRefObject<EditorControlHandle | null>;
}

const SNIPPETS = ['Tab', '{', '}', '(', ')', ';', '"', '='];

export const MobileQuickBar: React.FC<MobileQuickBarProps> = ({ editorControlRef }) => {
  return (
    <div className="cx-mobile-quickbar" aria-label="Editor quick keys">
      <button
        type="button"
        className="cx-mobile-chip"
        onClick={() => editorControlRef.current?.triggerAction('undo')}
      >
        Undo
      </button>
      <button
        type="button"
        className="cx-mobile-chip"
        onClick={() => editorControlRef.current?.triggerAction('redo')}
      >
        Redo
      </button>
      <button
        type="button"
        className="cx-mobile-chip"
        onClick={() => editorControlRef.current?.triggerAction('actions.find')}
      >
        Find
      </button>
      {SNIPPETS.map((token) => (
        <button
          key={token}
          type="button"
          className="cx-mobile-chip"
          onClick={() =>
            editorControlRef.current?.insertText(token === 'Tab' ? '    ' : token)
          }
        >
          {token}
        </button>
      ))}
    </div>
  );
};
