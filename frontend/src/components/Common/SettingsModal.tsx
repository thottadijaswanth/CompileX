import React from 'react';
import type { EditorSettings } from '../../types/ide';
import { Modal } from './Modal';

interface SettingsModalProps {
  settings: EditorSettings;
  onUpdate: (partial: Partial<EditorSettings>) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ settings, onUpdate, onClose }) => {
  return (
    <Modal
      title="Workspace Settings"
      onClose={onClose}
      footer={
        <button type="button" className="cx-btn cx-btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="cx-field">
        <label htmlFor="cx-setting-theme">Theme</label>
        <select
          id="cx-setting-theme"
          className="cx-select"
          style={{ maxWidth: '100%', height: 34 }}
          value={settings.theme}
          onChange={(e) => onUpdate({ theme: e.target.value as EditorSettings['theme'] })}
        >
          <option value="dark">Dark (Default)</option>
          <option value="light">Light</option>
        </select>
      </div>

      <div className="cx-field">
        <label htmlFor="cx-setting-fontsize">Editor Font Size ({settings.fontSize}px)</label>
        <input
          id="cx-setting-fontsize"
          type="range"
          min={11}
          max={22}
          value={settings.fontSize}
          onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })}
        />
      </div>

      <div className="cx-field">
        <label htmlFor="cx-setting-tabsize">Tab Size</label>
        <select
          id="cx-setting-tabsize"
          className="cx-select"
          style={{ maxWidth: '100%', height: 34 }}
          value={settings.tabSize}
          onChange={(e) => onUpdate({ tabSize: Number(e.target.value) })}
        >
          <option value={2}>2 spaces</option>
          <option value={4}>4 spaces</option>
        </select>
      </div>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={settings.wordWrap === 'on'}
          onChange={(e) => onUpdate({ wordWrap: e.target.checked ? 'on' : 'off' })}
        />
        <span>Enable Word Wrap</span>
      </label>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={settings.minimap}
          onChange={(e) => onUpdate({ minimap: e.target.checked })}
        />
        <span>Show Editor Minimap (Desktop)</span>
      </label>

      <div
        style={{
          marginTop: 4,
          padding: '10px 12px',
          borderRadius: 'var(--radius-sm)',
          border: '1px solid var(--border-subtle)',
          background: 'var(--bg-elevated)',
          fontSize: 11.5,
          color: 'var(--text-secondary)',
          lineHeight: 1.5,
        }}
      >
        <div>
          <strong>Browser Execution Runtimes:</strong> Python (Pyodide WASM), C/C++ (YoWASP Clang +
          WASI), Java (Built with{' '}
          <a
            href="https://cheerpj.com"
            target="_blank"
            rel="noreferrer"
            style={{ color: 'var(--accent)' }}
          >
            CheerpJ
          </a>
          ).
        </div>
        <div style={{ marginTop: 4 }}>
          Code runs inside dedicated Web Workers against an in-memory virtual workspace. Browser
          WebAssembly isolation protects your OS and origin, which differs from server-side
          Linux container cgroups.
        </div>
      </div>
    </Modal>
  );
};
