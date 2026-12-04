import React, { useRef, useState } from 'react';
import {
  Archive,
  Copy,
  Download,
  FolderKanban,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useWorkspace } from '../../store/workspaceStore';
import { LANGUAGES } from '../../utils/languages';
import { NewProjectModal } from '../Common/NewProjectModal';
import { InputDialog } from '../Common/InputDialog';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import type { Project } from '../../types/ide';
import {
  buildAllProjectsZipBlob,
  buildProjectZipBlob,
  importProjectFromZipData,
  sanitizeArchiveFolderName,
  triggerBrowserDownload,
} from '../../utils/projectArchive';

export const ProjectsPanel: React.FC = () => {
  const {
    state,
    activeProject,
    createProject,
    duplicateProject,
    importProject,
    selectProject,
    renameProject,
    deleteProject,
  } = useWorkspace();

  const [showNewModal, setShowNewModal] = useState(false);
  const [renamingProject, setRenamingProject] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; message: string } | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportProject = async (project: Project) => {
    try {
      const projectNodes = state.nodes.filter((n) => n.projectId === project.id);
      const blob = await buildProjectZipBlob(project, projectNodes);
      triggerBrowserDownload(blob, `${sanitizeArchiveFolderName(project.name)}.zip`);
      setFeedback({ kind: 'ok', message: `Exported "${project.name}" as ZIP.` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to export project.',
      });
    }
  };

  const handleExportAll = async () => {
    if (state.projects.length === 0) return;
    try {
      const blob = await buildAllProjectsZipBlob(state.projects, state.nodes);
      triggerBrowserDownload(blob, 'compilex-workspace-backup.zip');
      setFeedback({
        kind: 'ok',
        message: `Exported ${state.projects.length} project(s) as backup ZIP.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to export workspace backup.',
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const result = await importProjectFromZipData(file, file.name);
      const res = importProject(result.project, result.nodes);
      if (!res.ok) {
        setFeedback({ kind: 'error', message: res.error });
        return;
      }
      const skippedNote =
        result.skippedEntries.length > 0
          ? ` (${result.skippedEntries.length} unsafe/invalid path(s) skipped)`
          : '';
      setFeedback({
        kind: 'ok',
        message: `Imported "${result.project.name}" with ${result.importedFilesCount} file(s)${skippedNote}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to import ZIP archive.',
      });
    }
  };

  return (
    <>
      <div className="cx-sidebar-header">
        <span>Projects</span>
        <button
          type="button"
          className="cx-icon-btn"
          title="New Project"
          aria-label="New Project"
          onClick={() => setShowNewModal(true)}
        >
          <Plus size={15} />
        </button>
      </div>

      <div className="cx-sidebar-body">
        <div className="cx-panel-section">
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="cx-btn cx-btn-primary"
              style={{ flex: 1 }}
              onClick={() => setShowNewModal(true)}
            >
              <Plus size={14} /> New
            </button>
            <button
              type="button"
              className="cx-btn"
              title="Import Project from ZIP"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} /> Import ZIP
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            style={{ display: 'none' }}
            aria-label="Import project ZIP file"
            onChange={(e) => void handleImportFile(e)}
          />

          {state.projects.length > 0 && (
            <button
              type="button"
              className="cx-btn"
              style={{ width: '100%' }}
              onClick={() => void handleExportAll()}
            >
              <Archive size={14} /> Export All Projects (ZIP)
            </button>
          )}

          {feedback && (
            <div
              role="status"
              style={{
                padding: '7px 9px',
                borderRadius: 'var(--radius-sm)',
                fontSize: 12,
                background:
                  feedback.kind === 'error' ? 'var(--danger-soft)' : 'var(--accent-soft)',
                color: feedback.kind === 'error' ? 'var(--danger)' : 'var(--text-primary)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              {feedback.message}
            </div>
          )}

          {state.projects.map((project) => {
            const isActive = activeProject?.id === project.id;
            const fileCount = state.nodes.filter(
              (n) => n.projectId === project.id && n.type === 'file',
            ).length;

            return (
              <div
                key={project.id}
                className={`cx-project-card ${isActive ? 'active' : ''}`}
              >
                <div className="cx-project-row">
                  <button
                    type="button"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      fontWeight: 600,
                      textAlign: 'left',
                      flex: 1,
                      minWidth: 0,
                    }}
                    onClick={() => selectProject(project.id)}
                  >
                    <FolderKanban size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {project.name}
                    </span>
                  </button>

                  <div style={{ display: 'flex', gap: 1 }}>
                    <button
                      type="button"
                      className="cx-icon-btn"
                      title={`Export ${project.name} as ZIP`}
                      aria-label={`Export ${project.name} as ZIP`}
                      onClick={() => void handleExportProject(project)}
                    >
                      <Download size={13} />
                    </button>
                    <button
                      type="button"
                      className="cx-icon-btn"
                      title={`Duplicate ${project.name}`}
                      aria-label={`Duplicate ${project.name}`}
                      onClick={() => {
                        const res = duplicateProject(project.id);
                        if (res.ok) {
                          setFeedback({
                            kind: 'ok',
                            message: `Duplicated "${project.name}".`,
                          });
                        }
                      }}
                    >
                      <Copy size={13} />
                    </button>
                    <button
                      type="button"
                      className="cx-icon-btn"
                      title={`Rename ${project.name}`}
                      aria-label={`Rename ${project.name}`}
                      onClick={() => setRenamingProject(project)}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="cx-icon-btn"
                      title={`Delete ${project.name}`}
                      aria-label={`Delete ${project.name}`}
                      onClick={() => setDeletingProject(project)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>{LANGUAGES[project.defaultLanguage].label}</span>
                  <span>
                    {fileCount} {fileCount === 1 ? 'file' : 'files'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {showNewModal && (
        <NewProjectModal
          onClose={() => setShowNewModal(false)}
          onCreate={(name, language) => {
            const res = createProject(name, language);
            if (!res.ok) return res.error;
            setShowNewModal(false);
            return null;
          }}
        />
      )}

      {renamingProject && (
        <InputDialog
          title="Rename Project"
          label="Project Name"
          initialValue={renamingProject.name}
          submitLabel="Rename"
          onCancel={() => setRenamingProject(null)}
          onSubmit={(value) => {
            const res = renameProject(renamingProject.id, value);
            if (!res.ok) return res.error;
            setRenamingProject(null);
            return null;
          }}
        />
      )}

      {deletingProject && (
        <ConfirmDialog
          title={`Delete "${deletingProject.name}"`}
          message={`Delete project "${deletingProject.name}" and all of its files? This cannot be undone.`}
          confirmLabel="Delete Project"
          danger
          onCancel={() => setDeletingProject(null)}
          onConfirm={() => {
            deleteProject(deletingProject.id);
            setDeletingProject(null);
          }}
        />
      )}
    </>
  );
};
