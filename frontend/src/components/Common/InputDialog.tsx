import React, { useState } from 'react';
import { Modal } from './Modal';

interface InputDialogProps {
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  submitLabel?: string;
  onSubmit: (value: string) => string | null;
  onCancel: () => void;
}

export const InputDialog: React.FC<InputDialogProps> = ({
  title,
  label,
  initialValue = '',
  placeholder,
  submitLabel = 'Save',
  onSubmit,
  onCancel,
}) => {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onSubmit(value);
    if (err) {
      setError(err);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="cx-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" form="cx-input-dialog-form" className="cx-btn cx-btn-primary">
            {submitLabel}
          </button>
        </>
      }
    >
      <form id="cx-input-dialog-form" onSubmit={handleFormSubmit} className="cx-field">
        <label htmlFor="cx-input-dialog-field">{label}</label>
        <input
          id="cx-input-dialog-field"
          className="cx-input"
          autoFocus
          value={value}
          placeholder={placeholder}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
        />
        {error && <span className="cx-error-text">{error}</span>}
      </form>
    </Modal>
  );
};
