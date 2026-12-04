import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderInput,
  MoreVertical,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { FileSystemNode, NodeType, TreeNode } from '../../types/ide';
import { useWorkspace } from '../../store/workspaceStore';
import { buildFileTree, isFolderNonEmpty } from '../../utils/fileTree';
import { downloadTextFile } from '../../utils/projectArchive';
import { InputDialog } from '../Common/InputDialog';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { MoveNodeDialog } from './MoveNodeDialog';

interface ContextMenuState {
  node: TreeNode;
  x: number;
  y: number;
}

type DialogState =
  | { kind: 'create'; parentId: string | null; nodeType: NodeType }
  | { kind: 'rename'; node: FileSystemNode }
  | { kind: 'delete'; node: FileSystemNode }
  | { kind: 'move'; node: FileSystemNode }
  | null;

interface ExplorerPanelProps {
  onFileOpened?: () => void;
}

export const ExplorerPanel: React.FC<ExplorerPanelProps> = ({ onFileOpened }) => {
  const {
    state,
    activeProject,
    activeProjectNodes,
    createNode,
    renameNode,
    deleteNode,
    moveNode,
    openFile,
    toggleFolder,
  } = useWorkspace();

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | '__root__' | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const tree = useMemo(
    () => (activeProject ? buildFileTree(activeProjectNodes, activeProject.id) : []),
    [activeProject, activeProjectNodes],
  );

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!toastError) return;
    const timer = window.setTimeout(() => setToastError(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastError]);

  if (!activeProject) {
    return (
      <div className="cx-panel-section">
        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
          No project selected. Create or select a project to view files.
        </p>
      </div>
    );
  }

  const expandedSet = new Set(activeProject.expandedFolderIds);
  const dirtySet = new Set(state.dirtyFileIds);

  const openContextAt = (node: TreeNode, x: number, y: number) => {
    const safeX = Math.min(x, window.innerWidth - 190);
    const safeY = Math.min(y, window.innerHeight - 220);
    setContextMenu({ node, x: Math.max(8, safeX), y: Math.max(8, safeY) });
  };

  const requestDelete = (node: FileSystemNode) => {
    if (node.type === 'folder' && !isFolderNonEmpty(activeProjectNodes, node.id)) {
      deleteNode(node.id);
      return;
    }
    setDialog({ kind: 'delete', node });
  };

  const handleDropOnTarget = (targetParentId: string | null) => {
    if (!draggedId) return;
    const res = moveNode(draggedId, targetParentId);
    if (!res.ok) {
      setToastError(res.error);
    }
    setDraggedId(null);
    setDropTargetId(null);
  };

  const renderTree = (nodes: TreeNode[], depth: number): React.ReactNode => {
    return nodes.map((node) => {
      const isFolder = node.type === 'folder';
      const isExpanded = isFolder && expandedSet.has(node.id);
      const isActive = !isFolder && activeProject.activeFileId === node.id;
      const isDirty = !isFolder && dirtySet.has(node.id);
      const isDropTarget = isFolder && dropTargetId === node.id;

      return (
        <React.Fragment key={node.id}>
          <div
            role="treeitem"
            aria-expanded={isFolder ? isExpanded : undefined}
            aria-selected={isActive}
            draggable
            onDragStart={(e) => {
              setDraggedId(node.id);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', node.id);
            }}
            onDragEnd={() => {
              setDraggedId(null);
              setDropTargetId(null);
            }}
            onDragOver={(e) => {
              if (!isFolder || !draggedId || draggedId === node.id) return;
              e.preventDefault();
              setDropTargetId(node.id);
            }}
            onDragLeave={() => {
              if (dropTargetId === node.id) setDropTargetId(null);
            }}
            onDrop={(e) => {
              if (!isFolder) return;
              e.preventDefault();
              e.stopPropagation();
              handleDropOnTarget(node.id);
            }}
            className={`cx-tree-item ${isActive ? 'active' : ''} ${isDropTarget ? 'drop-target' : ''}`}
            style={{ paddingLeft: `${10 + depth * 14}px` }}
            onClick={() => {
              if (isFolder) {
                toggleFolder(node.id);
              } else {
                openFile(node.id);
                onFileOpened?.();
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              openContextAt(node, e.clientX, e.clientY);
            }}
            onTouchStart={(e) => {
              const touch = e.touches[0];
              if (!touch) return;
              const cx = touch.clientX;
              const cy = touch.clientY;
              longPressTimerRef.current = window.setTimeout(() => {
                openContextAt(node, cx, cy);
              }, 520);
            }}
            onTouchEnd={() => {
              if (longPressTimerRef.current) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
            }}
            onTouchMove={() => {
              if (longPressTimerRef.current) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
            }}
          >
            <div className="cx-tree-item-main">
              {isFolder ? (
                <>
                  {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {isExpanded ? (
                    <FolderOpen size={15} color="var(--accent)" />
                  ) : (
                    <Folder size={15} color="var(--accent)" />
                  )}
                </>
              ) : (
                <>
                  <span style={{ width: 14, display: 'inline-block' }} />
                  <FileCode2 size={15} />
                </>
              )}
              <span className="cx-tree-label">{node.name}</span>
              {isDirty && <span className="cx-tab-dirty" title="Modified in session" />}
            </div>

            <button
              type="button"
              className="cx-tree-more"
              title={`Actions for ${node.name}`}
              aria-label={`Actions for ${node.name}`}
              onClick={(e) => {
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                openContextAt(node, rect.left, rect.bottom + 4);
              }}
            >
              <MoreVertical size={14} />
            </button>
          </div>

          {isFolder && isExpanded && renderTree(node.children, depth + 1)}
        </React.Fragment>
      );
    });
  };

  return (
    <>
      <div className="cx-sidebar-header">
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {activeProject.name}
        </span>
        <div className="cx-sidebar-actions">
          <button
            type="button"
            className="cx-icon-btn"
            title="New File"
            aria-label="New File"
            onClick={() => setDialog({ kind: 'create', parentId: null, nodeType: 'file' })}
          >
            <FilePlus size={15} />
          </button>
          <button
            type="button"
            className="cx-icon-btn"
            title="New Folder"
            aria-label="New Folder"
            onClick={() => setDialog({ kind: 'create', parentId: null, nodeType: 'folder' })}
          >
            <FolderPlus size={15} />
          </button>
        </div>
      </div>

      {toastError && (
        <div style={{ padding: '6px 10px', background: 'var(--danger-soft)', color: 'var(--danger)', fontSize: 12 }}>
          {toastError}
        </div>
      )}

      <div
        className="cx-sidebar-body"
        role="tree"
        aria-label="Project Files"
        onDragOver={(e) => {
          if (!draggedId) return;
          e.preventDefault();
          setDropTargetId('__root__');
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDropOnTarget(null);
        }}
      >
        {tree.length === 0 ? (
          <div className="cx-panel-section">
            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: 12 }}>
              This project has no files yet. Create a file or folder above.
            </p>
          </div>
        ) : (
          renderTree(tree, 0)
        )}
      </div>

      {contextMenu && (
        <div
          className="cx-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.node.type === 'folder' && (
            <>
              <button
                type="button"
                className="cx-context-item"
                onClick={() => {
                  setDialog({ kind: 'create', parentId: contextMenu.node.id, nodeType: 'file' });
                  setContextMenu(null);
                }}
              >
                <FilePlus size={14} /> New File
              </button>
              <button
                type="button"
                className="cx-context-item"
                onClick={() => {
                  setDialog({ kind: 'create', parentId: contextMenu.node.id, nodeType: 'folder' });
                  setContextMenu(null);
                }}
              >
                <FolderPlus size={14} /> New Folder
              </button>
              <div className="cx-context-divider" />
            </>
          )}
          <button
            type="button"
            className="cx-context-item"
            onClick={() => {
              setDialog({ kind: 'rename', node: contextMenu.node });
              setContextMenu(null);
            }}
          >
            <Pencil size={14} /> Rename
          </button>
          <button
            type="button"
            className="cx-context-item"
            onClick={() => {
              setDialog({ kind: 'move', node: contextMenu.node });
              setContextMenu(null);
            }}
          >
            <FolderInput size={14} /> Move to...
          </button>
          {contextMenu.node.type === 'file' && (
            <button
              type="button"
              className="cx-context-item"
              onClick={() => {
                downloadTextFile(contextMenu.node.name, contextMenu.node.content ?? '');
                setContextMenu(null);
              }}
            >
              <Download size={14} /> Download File
            </button>
          )}
          <div className="cx-context-divider" />
          <button
            type="button"
            className="cx-context-item danger"
            onClick={() => {
              const node = contextMenu.node;
              setContextMenu(null);
              requestDelete(node);
            }}
          >
            <Trash2 size={14} /> Delete
          </button>
        </div>
      )}

      {dialog?.kind === 'create' && (
        <InputDialog
          title={dialog.nodeType === 'file' ? 'Create New File' : 'Create New Folder'}
          label={dialog.nodeType === 'file' ? 'File Name' : 'Folder Name'}
          placeholder={dialog.nodeType === 'file' ? 'e.g. helper.py' : 'e.g. src'}
          submitLabel="Create"
          onCancel={() => setDialog(null)}
          onSubmit={(value) => {
            const res = createNode(activeProject.id, dialog.parentId, value, dialog.nodeType);
            if (!res.ok) return res.error;
            if (dialog.nodeType === 'file') {
              onFileOpened?.();
            }
            setDialog(null);
            return null;
          }}
        />
      )}

      {dialog?.kind === 'rename' && (
        <InputDialog
          title={`Rename ${dialog.node.type === 'folder' ? 'Folder' : 'File'}`}
          label="New Name"
          initialValue={dialog.node.name}
          submitLabel="Rename"
          onCancel={() => setDialog(null)}
          onSubmit={(value) => {
            const res = renameNode(dialog.node.id, value);
            if (!res.ok) return res.error;
            setDialog(null);
            return null;
          }}
        />
      )}

      {dialog?.kind === 'move' && (
        <MoveNodeDialog
          node={dialog.node}
          projectNodes={activeProjectNodes}
          onCancel={() => setDialog(null)}
          onMove={(targetParentId) => {
            const res = moveNode(dialog.node.id, targetParentId);
            if (!res.ok) return res.error;
            setDialog(null);
            return null;
          }}
        />
      )}

      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={`Delete "${dialog.node.name}"`}
          message={
            dialog.node.type === 'folder'
              ? `Folder "${dialog.node.name}" is not empty. Deleting it will permanently remove all nested files and folders inside.`
              : `Are you sure you want to delete "${dialog.node.name}"?`
          }
          confirmLabel="Delete"
          danger
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            deleteNode(dialog.node.id);
            setDialog(null);
          }}
        />
      )}
    </>
  );
};
