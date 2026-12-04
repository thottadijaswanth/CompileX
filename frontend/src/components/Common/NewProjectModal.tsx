import React, { useState } from 'react';
import type { LanguageId } from '../../types/ide';
import { LANGUAGE_LIST } from '../../utils/languages';
import { Modal } from './Modal';

interface NewProjectModalProps {
  onCreate: (name: string, language: LanguageId) => string | null;
  onClose: () => void;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({ onCreate, onClose }) => {
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<LanguageId>('python');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onCreate(name, language);
    if (err) {
      setError(err);
    }
  };

  return (
    <Modal
      title="New Project"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cx-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="cx-new-project-form" className="cx-btn cx-btn-primary">
            Create Project
          </button>
        </>
      }
    >
      <form id="cx-new-project-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="cx-field">
          <label htmlFor="cx-project-name">Project Name</label>
          <input
            id="cx-project-name"
            className="cx-input"
            autoFocus
            placeholder="e.g. Data Structures Lab"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
          />
        </div>

        <div className="cx-field">
          <label htmlFor="cx-project-lang">Starter Template Language</label>
          <select
            id="cx-project-lang"
            className="cx-select"
            style={{ maxWidth: '100%', height: 34 }}
            value={language}
            onChange={(e) => setLanguage(e.target.value as LanguageId)}
          >
            {LANGUAGE_LIST.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label} ({lang.defaultEntryFile})
              </option>
            ))}
          </select>
        </div>

        {error && <span className="cx-error-text">{error}</span>}
      </form>
    </Modal>
  );
};
