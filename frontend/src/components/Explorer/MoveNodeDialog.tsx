import React, { useMemo, useState } from 'react';
import type { FileSystemNode } from '../../types/ide';
import { getNodePath, isDescendantOrSelf } from '../../utils/fileTree';
import { Modal } from '../Common/Modal';

interface MoveNodeDialogProps {
  node: FileSystemNode;
  projectNodes: FileSystemNode[];
  onMove: (targetParentId: string | null) => string | null;
  onCancel: () => void;
}

export const MoveNodeDialog: React.FC<MoveNodeDialogProps> = ({
  node,
  projectNodes,
  onMove,
  onCancel,
}) => {
  const [selectedParentId, setSelectedParentId] = useState<string>(node.parentId ?? '__root__');
  const [error, setError] = useState<string | null>(null);

  const folders = useMemo(() => {
    return projectNodes
      .filter((n) => n.type === 'folder')
      .filter((folder) => {
        if (node.type === 'folder' && isDescendantOrSelf(projectNodes, folder.id, node.id)) {
          return false;
        }
        return true;
      })
      .map((folder) => ({
        id: folder.id,
        path: getNodePath(projectNodes, folder.id),
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [node, projectNodes]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const target = selectedParentId === '__root__' ? null : selectedParentId;
    const err = onMove(target);
    if (err) setError(err);
  };

  return (
    <Modal
      title={`Move "${node.name}"`}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="cx-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" form="cx-move-node-form" className="cx-btn cx-btn-primary">
            Move
          </button>
        </>
      }
    >
      <form id="cx-move-node-form" onSubmit={handleSubmit} className="cx-field">
        <label htmlFor="cx-move-target">Destination Folder</label>
        <select
          id="cx-move-target"
          className="cx-select"
          style={{ maxWidth: '100%', height: 34 }}
          value={selectedParentId}
          onChange={(e) => {
            setSelectedParentId(e.target.value);
            if (error) setError(null);
          }}
        >
          <option value="__root__">/ (Project Root)</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              /{folder.path}
            </option>
          ))}
        </select>
        {error && <span className="cx-error-text">{error}</span>}
      </form>
    </Modal>
  );
};
