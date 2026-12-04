import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileSystemNode, LanguageId, TestCase } from '../types/ide';
import { CompileXDatabase, db } from '../database/db';
import { createId } from '../utils/id';
import {
  buildSourceSnapshot,
  generateExecutionId,
  getEntryFilePath,
} from '../services/executionClient';
import { getBrowserRunner } from '../runtime/runnerRegistry';
import {
  evaluateTestCaseResponse,
  type ComparisonMode,
  type TestCaseExecutionResult,
} from '../utils/testCases';

export function useTestCases(
  projectId: string | null,
  database: CompileXDatabase = db,
) {
  const [testCases, setTestCases] = useState<TestCase[]>([]);
  const [results, setResults] = useState<Record<string, TestCaseExecutionResult>>({});
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>('normalized');
  const [isRunningAll, setIsRunningAll] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const batchScopeTokenRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    batchScopeTokenRef.current += 1;
    setResults({});
    setBatchError(null);
    setIsRunningAll(false);

    if (!projectId) {
      setTestCases([]);
      return;
    }

    void database.testCases
      .where('projectId')
      .equals(projectId)
      .sortBy('createdAt')
      .then((rows) => {
        if (!cancelled) setTestCases(rows);
      })
      .catch(() => {
        if (!cancelled) setTestCases([]);
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, database]);

  const addTestCase = useCallback(async () => {
    if (!projectId) return;
    const now = Date.now();
    const nextNum = testCases.length + 1;
    const item: TestCase = {
      id: createId(),
      projectId,
      name: `TC${nextNum}`,
      input: '',
      expectedOutput: '',
      comparisonMode,
      createdAt: now,
      updatedAt: now,
    };
    setTestCases((prev) => [...prev, item]);
    await database.testCases.put(item);
  }, [projectId, testCases.length, comparisonMode, database]);

  const updateTestCase = useCallback(
    async (id: string, partial: Partial<Pick<TestCase, 'name' | 'input' | 'expectedOutput'>>) => {
      const updatedAt = Date.now();
      setTestCases((prev) =>
        prev.map((tc) => (tc.id === id ? { ...tc, ...partial, updatedAt } : tc)),
      );
      await database.testCases.update(id, { ...partial, updatedAt });
    },
    [database],
  );

  const duplicateTestCase = useCallback(
    async (id: string) => {
      const source = testCases.find((tc) => tc.id === id);
      if (!source) return;
      const now = Date.now();
      const copy: TestCase = {
        ...source,
        id: createId(),
        name: `${source.name} (Copy)`,
        createdAt: now,
        updatedAt: now,
      };
      setTestCases((prev) => [...prev, copy]);
      await database.testCases.put(copy);
    },
    [testCases, database],
  );

  const deleteTestCase = useCallback(
    async (id: string) => {
      setTestCases((prev) => prev.filter((tc) => tc.id !== id));
      setResults((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await database.testCases.delete(id);
    },
    [database],
  );

  const executeSingle = useCallback(
    async (
      testCase: TestCase,
      language: LanguageId,
      projectNodes: FileSystemNode[],
      activeFileId: string | null,
      modeOverride?: ComparisonMode,
      expectedScopeToken?: number,
    ) => {
      const scopeToken = expectedScopeToken ?? batchScopeTokenRef.current;
      const files = buildSourceSnapshot(projectNodes);
      if (files.length === 0) {
        if (batchScopeTokenRef.current === scopeToken) {
          setBatchError('Project has no source files to execute.');
        }
        return;
      }

      if (batchScopeTokenRef.current !== scopeToken) return;

      setBatchError(null);
      setResults((prev) => ({
        ...prev,
        [testCase.id]: {
          testCaseId: testCase.id,
          status: 'running',
          actualOutput: '',
          stderr: '',
          durationMs: null,
        },
      }));

      const entryFile = getEntryFilePath(projectNodes, activeFileId, language);
      const runner = getBrowserRunner(language);
      const executionId = generateExecutionId(`tc_${language}`);

      try {
        const payload = await runner.runBatch({
          executionId,
          projectId: projectId ?? 'default',
          language,
          files,
          entryFile,
          stdin: testCase.input,
        });

        if (batchScopeTokenRef.current !== scopeToken || payload.executionId !== executionId) {
          return;
        }

        const evaluated = evaluateTestCaseResponse(
          testCase,
          payload,
          modeOverride ?? comparisonMode,
        );
        setResults((prev) => ({ ...prev, [testCase.id]: evaluated }));
      } catch (err) {
        if (batchScopeTokenRef.current !== scopeToken) return;
        const message =
          err instanceof Error
            ? err.message
            : 'Browser execution runtime failed for test case.';
        setResults((prev) => ({
          ...prev,
          [testCase.id]: {
            testCaseId: testCase.id,
            status: 'error',
            actualOutput: '',
            stderr: message,
            durationMs: null,
            errorMessage: message,
          },
        }));
        setBatchError(message);
      }
    },
    [comparisonMode, projectId],
  );

  const runSingleTestCase = useCallback(
    async (
      testCaseId: string,
      language: LanguageId,
      projectNodes: FileSystemNode[],
      activeFileId: string | null,
    ) => {
      const target = testCases.find((tc) => tc.id === testCaseId);
      if (!target) return;
      await executeSingle(
        target,
        language,
        projectNodes,
        activeFileId,
        undefined,
        batchScopeTokenRef.current,
      );
    },
    [testCases, executeSingle],
  );

  const runAllTestCases = useCallback(
    async (
      language: LanguageId,
      projectNodes: FileSystemNode[],
      activeFileId: string | null,
    ) => {
      if (testCases.length === 0) return;
      const scopeToken = ++batchScopeTokenRef.current;
      setIsRunningAll(true);
      setBatchError(null);
      try {
        for (const tc of testCases) {
          if (batchScopeTokenRef.current !== scopeToken) break;
          await executeSingle(tc, language, projectNodes, activeFileId, undefined, scopeToken);
        }
      } finally {
        if (batchScopeTokenRef.current === scopeToken) {
          setIsRunningAll(false);
        }
      }
    },
    [testCases, executeSingle],
  );

  return {
    testCases,
    results,
    comparisonMode,
    setComparisonMode,
    isRunningAll,
    batchError,
    addTestCase,
    updateTestCase,
    duplicateTestCase,
    deleteTestCase,
    runSingleTestCase,
    runAllTestCases,
  };
}
