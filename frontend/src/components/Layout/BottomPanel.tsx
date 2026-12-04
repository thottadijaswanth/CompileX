import React from 'react';
import { ChevronDown, ChevronUp, Code2, ListChecks, TerminalSquare, Terminal } from 'lucide-react';
import type { BottomPanelTab, TestCase } from '../../types/ide';
import type { InteractiveRunState } from '../../hooks/useInteractiveRun';
import type { TestCaseExecutionResult } from '../../utils/testCases';
import type { CompileXDatabase } from '../../database/db';
import { InteractiveConsole } from '../Console/InteractiveConsole';
import { TestCasesPanel } from '../TestCases/TestCasesPanel';
import {
  ProjectTerminal,
  type TerminalExecutionRecord,
} from '../Terminal/ProjectTerminal';

interface BottomPanelProps {
  database?: CompileXDatabase;
  activeTab: BottomPanelTab;
  collapsed: boolean;
  height: number;
  isMobile?: boolean;
  runState: InteractiveRunState;
  canRun: boolean;
  canRunTestCases?: boolean;
  consoleFocusNonce?: number;
  onRun: () => void;
  onStop: () => void;
  onClearConsole: () => void;
  onSendInput: (line: string) => void;
  testCases: TestCase[];
  testResults: Record<string, TestCaseExecutionResult>;
  isRunningAll: boolean;
  batchError: string | null;
  onAddTestCase: () => void;
  onUpdateTestCase: (
    id: string,
    partial: Partial<Pick<TestCase, 'name' | 'input' | 'expectedOutput'>>,
  ) => void;
  onDuplicateTestCase: (id: string) => void;
  onDeleteTestCase: (id: string) => void;
  onRunOneTestCase: (id: string) => void;
  onRunAllTestCases: () => void;
  onSelectTab: (tab: BottomPanelTab) => void;
  onToggleCollapse: () => void;
  onBackToEditor?: () => void;
  onRecordTerminalExecution?: (entry: TerminalExecutionRecord) => void;
}

export const BottomPanel: React.FC<BottomPanelProps> = ({
  database,
  activeTab,
  collapsed,
  height,
  isMobile = false,
  runState,
  canRun,
  canRunTestCases,
  consoleFocusNonce = 0,
  onRun,
  onStop,
  onClearConsole,
  onSendInput,
  testCases,
  testResults,
  isRunningAll,
  batchError,
  onAddTestCase,
  onUpdateTestCase,
  onDuplicateTestCase,
  onDeleteTestCase,
  onRunOneTestCase,
  onRunAllTestCases,
  onSelectTab,
  onToggleCollapse,
  onBackToEditor,
  onRecordTerminalExecution,
}) => {
  const showBody = !collapsed || isMobile;

  return (
    <section
      className="cx-bottom-panel"
      style={isMobile ? { flex: 1, minHeight: 0 } : { height: collapsed ? 36 : height }}
      aria-label="Output and Tools Panel"
    >
      <div className="cx-bottom-header">
        <div className="cx-bottom-tabs" role="tablist" aria-label="Bottom panel tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'console'}
            className={`cx-panel-tab ${activeTab === 'console' ? 'active' : ''}`}
            onClick={() => onSelectTab('console')}
          >
            <Terminal size={13} />
            <span>Console</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'testcases'}
            className={`cx-panel-tab ${activeTab === 'testcases' ? 'active' : ''}`}
            onClick={() => onSelectTab('testcases')}
          >
            <ListChecks size={13} />
            <span>Test Cases</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'terminal'}
            className={`cx-panel-tab ${activeTab === 'terminal' ? 'active' : ''}`}
            onClick={() => onSelectTab('terminal')}
          >
            <TerminalSquare size={13} />
            <span>Terminal</span>
          </button>
        </div>

        {isMobile ? (
          onBackToEditor && (
            <button
              type="button"
              className="cx-btn"
              style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
              onClick={onBackToEditor}
              aria-label="Back to Editor"
            >
              <Code2 size={13} /> Editor
            </button>
          )
        ) : (
          <button
            type="button"
            className="cx-icon-btn"
            title={collapsed ? 'Expand panel (Ctrl+J)' : 'Collapse panel (Ctrl+J)'}
            aria-label={collapsed ? 'Expand panel' : 'Collapse panel'}
            onClick={onToggleCollapse}
          >
            {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        )}
      </div>

      {/* Keep panes mounted (hidden via CSS when collapsed/inactive) so terminal and console state persist cleanly */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: showBody ? 'flex' : 'none',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: activeTab === 'console' ? 'flex' : 'none',
            flexDirection: 'column',
          }}
        >
          <InteractiveConsole
            runState={runState}
            canRun={canRun}
            focusNonce={consoleFocusNonce}
            onRun={onRun}
            onStop={onStop}
            onClear={onClearConsole}
            onSendInput={onSendInput}
          />
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: activeTab === 'testcases' ? 'flex' : 'none',
            flexDirection: 'column',
          }}
        >
          <TestCasesPanel
            testCases={testCases}
            results={testResults}
            isRunningAll={isRunningAll}
            canRun={canRunTestCases ?? canRun}
            batchError={batchError}
            onAdd={onAddTestCase}
            onUpdate={onUpdateTestCase}
            onDuplicate={onDuplicateTestCase}
            onDelete={onDeleteTestCase}
            onRunOne={onRunOneTestCase}
            onRunAll={onRunAllTestCases}
          />
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: activeTab === 'terminal' ? 'flex' : 'none',
            flexDirection: 'column',
          }}
        >
          <ProjectTerminal
            database={database}
            isVisible={showBody && activeTab === 'terminal'}
            onRecordExecution={onRecordTerminalExecution}
          />
        </div>
      </div>
    </section>
  );
};
