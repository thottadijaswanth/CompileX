import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WorkspaceProvider, useWorkspace } from './store/workspaceStore';
import { useMediaQuery } from './hooks/useMediaQuery';
import { isExecutionActive, useInteractiveRun } from './hooks/useInteractiveRun';
import { useTestCases } from './hooks/useTestCases';
import { detectLanguageFromFilename } from './utils/languages';
import { getNodePath } from './utils/fileTree';
import { createId } from './utils/id';
import {
  buildProjectZipBlob,
  downloadTextFile,
  sanitizeArchiveFolderName,
  triggerBrowserDownload,
} from './utils/projectArchive';
import type {
  BottomPanelTab,
  CursorPosition,
  ExecutionHistoryEntry,
  MobileViewTab,
  SidebarSection,
} from './types/ide';
import { TopBar } from './components/Layout/TopBar';
import { ActivityBar } from './components/Layout/ActivityBar';
import { ExplorerPanel } from './components/Explorer/ExplorerPanel';
import { SearchPanel } from './components/Explorer/SearchPanel';
import { ProjectsPanel } from './components/Explorer/ProjectsPanel';
import { EditorTabs } from './components/Editor/EditorTabs';
import {
  CodeEditor,
  type EditorControlHandle,
  type EditorRevealTarget,
} from './components/Editor/CodeEditor';
import { BottomPanel } from './components/Layout/BottomPanel';
import { StatusBar } from './components/Layout/StatusBar';
import { MobileDrawer, type MobileDrawerTab } from './components/Layout/MobileDrawer';
import { MobileQuickBar } from './components/Layout/MobileQuickBar';
import { MobileNavBar } from './components/Layout/MobileNavBar';
import { MobileDiagnosticsView } from './components/Mobile/MobileDiagnosticsView';
import { MobileHistoryView } from './components/Mobile/MobileHistoryView';
import { MobileMoreSheet } from './components/Mobile/MobileMoreSheet';
import { NewProjectModal } from './components/Common/NewProjectModal';
import { SettingsModal } from './components/Common/SettingsModal';
import { InputDialog } from './components/Common/InputDialog';

const IdeWorkspace: React.FC<{ database?: CompileXDatabase }> = ({ database }) => {
  const {
    state,
    activeProject,
    activeProjectNodes,
    activeFile,
    createProject,
    createNode,
    updateSettings,
    retrySave,
    dismissSaveError,
  } = useWorkspace();

  const { runState, startRun, sendInput, stopRun, clearConsole } = useInteractiveRun(
    activeProject?.id ?? null,
  );
  const {
    testCases,
    results: testResults,
    isRunningAll,
    batchError,
    addTestCase,
    updateTestCase,
    duplicateTestCase,
    deleteTestCase,
    runSingleTestCase,
    runAllTestCases,
  } = useTestCases(activeProject?.id ?? null, database);

  const isMobile = useMediaQuery('(max-width: 767px)');

  const [sidebarSection, setSidebarSection] = useState<SidebarSection>('explorer');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(252);

  const [bottomTab, setBottomTab] = useState<BottomPanelTab>('console');
  const [bottomCollapsed, setBottomCollapsed] = useState(false);
  const [bottomHeight, setBottomHeight] = useState(195);
  const [consoleFocusNonce, setConsoleFocusNonce] = useState(0);

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [mobileDrawerTab, setMobileDrawerTab] = useState<MobileDrawerTab>('explorer');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileView, setMobileView] = useState<MobileViewTab>('editor');
  const [executionHistory, setExecutionHistory] = useState<ExecutionHistoryEntry[]>([]);
  const recordedExecIdsRef = useRef<Set<string>>(new Set());

  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showNewFileModal, setShowNewFileModal] = useState(false);

  const [cursor, setCursor] = useState<CursorPosition>({ lineNumber: 1, column: 1 });
  const [revealTarget, setRevealTarget] = useState<EditorRevealTarget | null>(null);
  const editorControlRef = useRef<EditorControlHandle | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.settings.theme);
  }, [state.settings.theme]);

  // Adapt cleanly to Android virtual keyboard opening/closing via visualViewport
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv || !isMobile) {
      document.documentElement.style.removeProperty('--cx-viewport-height');
      document.documentElement.classList.remove('cx-keyboard-open');
      return;
    }
    const syncViewport = () => {
      document.documentElement.style.setProperty('--cx-viewport-height', `${Math.round(vv.height)}px`);
      const keyboardLikelyOpen = vv.height < window.innerHeight * 0.78;
      document.documentElement.classList.toggle('cx-keyboard-open', keyboardLikelyOpen);
    };
    syncViewport();
    vv.addEventListener('resize', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      document.documentElement.style.removeProperty('--cx-viewport-height');
      document.documentElement.classList.remove('cx-keyboard-open');
    };
  }, [isMobile]);

  const appendExecutionHistory = useCallback((entry: Omit<ExecutionHistoryEntry, 'id'>) => {
    if (recordedExecIdsRef.current.has(entry.executionId)) return;
    recordedExecIdsRef.current.add(entry.executionId);
    setExecutionHistory((prev) => [{ ...entry, id: createId() }, ...prev].slice(0, 50));
  }, []);

  // Capture finished Console runs into Execution History automatically
  useEffect(() => {
    const execId = runState.executionId;
    if (!execId || isExecutionActive(runState.status) || runState.status === 'idle') return;
    const lang =
      (runState.entryFile ? detectLanguageFromFilename(runState.entryFile) : null) ??
      activeProject?.defaultLanguage ??
      'python';
    const preview = runState.segments
      .map((s) => s.text)
      .join('')
      .slice(0, 600);
    appendExecutionHistory({
      executionId: execId,
      projectId: runState.projectId ?? activeProject?.id ?? 'default',
      entryFile: runState.entryFile ?? 'Active File',
      language: lang,
      status: runState.status,
      exitCode: runState.exitCode,
      durationMs: runState.durationMs,
      outputPreview: preview,
      origin: 'console',
      timestamp: Date.now(),
    });
  }, [
    activeProject?.defaultLanguage,
    activeProject?.id,
    appendExecutionHistory,
    runState.durationMs,
    runState.entryFile,
    runState.executionId,
    runState.exitCode,
    runState.projectId,
    runState.segments,
    runState.status,
  ]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((prev) => !prev);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setBottomCollapsed((prev) => !prev);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSidebarSection('search');
        setSidebarOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSelectSidebarSection = (section: SidebarSection) => {
    if (section === 'settings') {
      setShowSettingsModal(true);
      return;
    }
    if (sidebarOpen && sidebarSection === section) {
      setSidebarOpen(false);
    } else {
      setSidebarSection(section);
      setSidebarOpen(true);
    }
  };

  const handleSidebarResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = sidebarWidth;

      const onMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startX;
        const clamped = Math.max(190, Math.min(460, startWidth + delta));
        setSidebarWidth(clamped);
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [sidebarWidth],
  );

  const handleBottomResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startY = e.clientY;
      const startHeight = bottomHeight;
      setBottomCollapsed(false);

      const onMove = (moveEvent: MouseEvent) => {
        const delta = startY - moveEvent.clientY;
        const clamped = Math.max(110, Math.min(460, startHeight + delta));
        setBottomHeight(clamped);
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [bottomHeight],
  );

  const handleSearchMatch = (fileId: string, lineNumber: number, column: number) => {
    setRevealTarget({
      fileId,
      lineNumber,
      column,
      nonce: Date.now(),
    });
    if (isMobile) {
      setMobileView('editor');
    }
  };

  const canRun = Boolean(activeProject && activeFile);
  const canRunTestCases = Boolean(
    activeProject && activeProjectNodes.some((n) => n.type === 'file'),
  );
  const isRunning = isExecutionActive(runState.status);

  const getEffectiveLanguage = () => {
    if (!activeProject) return 'python' as const;
    if (!activeFile) return activeProject.defaultLanguage;
    return (
      detectLanguageFromFilename(activeFile.name) ??
      activeFile.languageOverride ??
      activeProject.defaultLanguage
    );
  };

  const handleOpenBottomTabFromActivity = (tab: BottomPanelTab) => {
    setBottomTab(tab);
    setBottomCollapsed(false);
    if (tab === 'console') {
      setConsoleFocusNonce((n) => n + 1);
    }
  };

  const handleRun = () => {
    if (!activeProject || !canRun) return;
    if (isMobile) {
      setMobileDrawerOpen(false);
      setMobileView('console');
    } else {
      setBottomTab('console');
      setBottomCollapsed(false);
    }
    setConsoleFocusNonce((n) => n + 1);

    startRun(getEffectiveLanguage(), activeProjectNodes, activeFile?.id ?? null);
  };

  const handleRunAll = () => {
    if (!activeProject || !canRunTestCases) return;
    if (isMobile) {
      setMobileDrawerOpen(false);
      setMobileView('testcases');
    } else {
      setBottomTab('testcases');
      setBottomCollapsed(false);
    }
    if (testCases.length > 0) {
      void runAllTestCases(getEffectiveLanguage(), activeProjectNodes, activeFile?.id ?? null);
    }
  };

  return (
    <div className="cx-shell">
      <TopBar
        isMobile={isMobile}
        isRunning={isRunning}
        canRun={canRun}
        onRun={handleRun}
        onStop={stopRun}
        onOpenMobileDrawer={() => {
          setMobileMoreOpen(false);
          setMobileDrawerTab('explorer');
          setMobileDrawerOpen((open) => !open);
        }}
        onOpenNewProject={() => setShowNewProjectModal(true)}
        onOpenNewFile={() => setShowNewFileModal(true)}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      {state.saveError && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '6px 12px',
            background: 'var(--danger-soft)',
            borderBottom: '1px solid var(--danger)',
            color: 'var(--danger)',
            fontSize: 12,
          }}
        >
          <span>{state.saveError}</span>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button type="button" className="cx-btn" onClick={() => void retrySave()}>
              Retry Save
            </button>
            <button type="button" className="cx-btn" onClick={dismissSaveError}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {isMobile ? (
        <>
          <main className="cx-main" style={{ flexDirection: 'column' }}>
            <div
              className="cx-center-col"
              style={{
                flex: 1,
                display: mobileView === 'editor' ? 'flex' : 'none',
              }}
            >
              <EditorTabs />
              <MobileQuickBar editorControlRef={editorControlRef} />
              <CodeEditor
                isMobile
                revealTarget={revealTarget}
                onCursorChange={setCursor}
                controlRef={editorControlRef}
                onCreateNewFile={() => setShowNewFileModal(true)}
                onCreateNewProject={() => setShowNewProjectModal(true)}
              />
            </div>

            {mobileView === 'debug' && activeProject && (
              <MobileDiagnosticsView
                projectId={activeProject.id}
                projectNodes={activeProjectNodes}
                activeFilePath={
                  activeFile ? getNodePath(activeProjectNodes, activeFile.id) || activeFile.name : null
                }
                language={getEffectiveLanguage()}
                runState={runState}
                onBackToEditor={() => setMobileView('editor')}
                onOpenConsole={() => setMobileView('console')}
              />
            )}

            {mobileView === 'history' && (
              <MobileHistoryView
                entries={executionHistory.filter(
                  (e) => !activeProject || e.projectId === activeProject.id,
                )}
                onClear={() => setExecutionHistory([])}
                onBackToEditor={() => setMobileView('editor')}
              />
            )}

            <div
              style={{
                flex: 1,
                minHeight: 0,
                display:
                  mobileView === 'console' ||
                  mobileView === 'testcases' ||
                  mobileView === 'terminal'
                    ? 'flex'
                    : 'none',
                flexDirection: 'column',
              }}
            >
              <BottomPanel
                database={database}
                activeTab={
                  mobileView === 'console' ||
                  mobileView === 'testcases' ||
                  mobileView === 'terminal'
                    ? mobileView
                    : 'console'
                }
                collapsed={
                  mobileView !== 'console' &&
                  mobileView !== 'testcases' &&
                  mobileView !== 'terminal'
                }
                height={0}
                isMobile
                runState={runState}
                canRun={canRun}
                canRunTestCases={canRunTestCases}
                consoleFocusNonce={consoleFocusNonce}
                onRun={handleRun}
                onStop={stopRun}
                onClearConsole={clearConsole}
                onSendInput={sendInput}
                testCases={testCases}
                testResults={testResults}
                isRunningAll={isRunningAll}
                batchError={batchError}
                onAddTestCase={() => void addTestCase()}
                onUpdateTestCase={(id, partial) => void updateTestCase(id, partial)}
                onDuplicateTestCase={(id) => void duplicateTestCase(id)}
                onDeleteTestCase={(id) => void deleteTestCase(id)}
                onRunOneTestCase={(id) =>
                  void runSingleTestCase(
                    id,
                    getEffectiveLanguage(),
                    activeProjectNodes,
                    activeFile?.id ?? null,
                  )
                }
                onRunAllTestCases={handleRunAll}
                onSelectTab={(tab) => setMobileView(tab)}
                onToggleCollapse={() => undefined}
                onBackToEditor={() => setMobileView('editor')}
                onRecordTerminalExecution={(entry) => appendExecutionHistory(entry)}
              />
            </div>
          </main>

          <MobileNavBar
            activeView={mobileView}
            drawerOpen={mobileDrawerOpen}
            moreOpen={mobileMoreOpen}
            onOpenDrawer={() => {
              setMobileMoreOpen(false);
              setMobileDrawerTab('explorer');
              setMobileDrawerOpen((open) => !open);
            }}
            onSelectView={(view) => {
              setMobileDrawerOpen(false);
              setMobileMoreOpen(false);
              setMobileView(view);
            }}
            onOpenMore={() => {
              setMobileDrawerOpen(false);
              setMobileMoreOpen((open) => !open);
            }}
          />

          <MobileDrawer
            open={mobileDrawerOpen}
            initialTab={mobileDrawerTab}
            onClose={() => setMobileDrawerOpen(false)}
            onFileOpened={() => setMobileView('editor')}
            onSelectSearchMatch={handleSearchMatch}
          />

          <MobileMoreSheet
            open={mobileMoreOpen}
            theme={state.settings.theme}
            hasActiveFile={Boolean(activeFile)}
            activeFileName={activeFile?.name}
            hasActiveProject={Boolean(activeProject)}
            onClose={() => setMobileMoreOpen(false)}
            onOpenEditor={() => setMobileView('editor')}
            onOpenSearch={() => {
              setMobileDrawerTab('search');
              setMobileDrawerOpen(true);
            }}
            onOpenProjects={() => {
              setMobileDrawerTab('projects');
              setMobileDrawerOpen(true);
            }}
            onNewFile={() => setShowNewFileModal(true)}
            onNewProject={() => setShowNewProjectModal(true)}
            onDownloadFile={() => {
              if (activeFile) {
                downloadTextFile(activeFile.name, activeFile.content ?? '');
              }
            }}
            onExportProjectZip={() => {
              if (!activeProject) return;
              void buildProjectZipBlob(activeProject, activeProjectNodes).then((blob) => {
                triggerBrowserDownload(blob, `${sanitizeArchiveFolderName(activeProject.name)}.zip`);
              });
            }}
            onToggleTheme={() =>
              updateSettings({ theme: state.settings.theme === 'dark' ? 'light' : 'dark' })
            }
            onOpenSettings={() => setShowSettingsModal(true)}
          />
        </>
      ) : (
        <>
          <main className="cx-main">
            <ActivityBar
              activeSection={sidebarSection}
              sidebarOpen={sidebarOpen}
              activeBottomTab={bottomTab}
              bottomCollapsed={bottomCollapsed}
              onSelectSection={handleSelectSidebarSection}
              onOpenBottomTab={handleOpenBottomTabFromActivity}
              onOpenSettings={() => setShowSettingsModal(true)}
            />

            {sidebarOpen && (
              <>
                <aside
                  className="cx-sidebar"
                  style={{ width: sidebarWidth }}
                  aria-label="Workspace Sidebar"
                >
                  {sidebarSection === 'explorer' && <ExplorerPanel />}
                  {sidebarSection === 'search' && (
                    <SearchPanel onSelectMatch={handleSearchMatch} />
                  )}
                  {sidebarSection === 'projects' && <ProjectsPanel />}
                </aside>

                <div
                  className="cx-resizer-v"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize sidebar"
                  onMouseDown={handleSidebarResizeStart}
                />
              </>
            )}

            <div className="cx-center-col">
              <EditorTabs />
              <CodeEditor
                isMobile={false}
                revealTarget={revealTarget}
                onCursorChange={setCursor}
                controlRef={editorControlRef}
                onCreateNewFile={() => setShowNewFileModal(true)}
                onCreateNewProject={() => setShowNewProjectModal(true)}
              />

              {!bottomCollapsed && (
                <div
                  className="cx-resizer-h"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize bottom panel"
                  onMouseDown={handleBottomResizeStart}
                />
              )}

              <BottomPanel
                database={database}
                activeTab={bottomTab}
                collapsed={bottomCollapsed}
                height={bottomHeight}
                runState={runState}
                canRun={canRun}
                canRunTestCases={canRunTestCases}
                consoleFocusNonce={consoleFocusNonce}
                onRun={handleRun}
                onStop={stopRun}
                onClearConsole={clearConsole}
                onSendInput={sendInput}
                testCases={testCases}
                testResults={testResults}
                isRunningAll={isRunningAll}
                batchError={batchError}
                onAddTestCase={() => void addTestCase()}
                onUpdateTestCase={(id, partial) => void updateTestCase(id, partial)}
                onDuplicateTestCase={(id) => void duplicateTestCase(id)}
                onDeleteTestCase={(id) => void deleteTestCase(id)}
                onRunOneTestCase={(id) =>
                  void runSingleTestCase(
                    id,
                    getEffectiveLanguage(),
                    activeProjectNodes,
                    activeFile?.id ?? null,
                  )
                }
                onRunAllTestCases={handleRunAll}
                onSelectTab={(tab) => {
                  setBottomTab(tab);
                  setBottomCollapsed(false);
                }}
                onToggleCollapse={() => setBottomCollapsed((prev) => !prev)}
              />
            </div>
          </main>

          <StatusBar cursor={cursor} />
        </>
      )}

      {showNewProjectModal && (
        <NewProjectModal
          onClose={() => setShowNewProjectModal(false)}
          onCreate={(name, language) => {
            const res = createProject(name, language);
            if (!res.ok) return res.error;
            setShowNewProjectModal(false);
            return null;
          }}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          settings={state.settings}
          onUpdate={updateSettings}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {showNewFileModal && activeProject && (
        <InputDialog
          title="Create New File"
          label="File Name"
          placeholder="e.g. main.py"
          submitLabel="Create"
          onCancel={() => setShowNewFileModal(false)}
          onSubmit={(name) => {
            const res = createNode(activeProject.id, null, name, 'file');
            if (!res.ok) return res.error;
            setShowNewFileModal(false);
            return null;
          }}
        />
      )}
    </div>
  );
};

import type { CompileXDatabase } from './database/db';

export const App: React.FC<{ database?: CompileXDatabase }> = ({ database }) => {
  return (
    <WorkspaceProvider database={database}>
      <IdeWorkspace database={database} />
    </WorkspaceProvider>
  );
};

export default App;
