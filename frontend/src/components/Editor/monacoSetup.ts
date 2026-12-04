import { loader } from '@monaco-editor/react';

let setupPromise: Promise<void> | null = null;

export function ensureMonacoConfigured(): Promise<void> {
  if (setupPromise) return setupPromise;

  if (typeof window === 'undefined' || typeof Worker === 'undefined' || import.meta.env.MODE === 'test') {
    setupPromise = Promise.resolve();
    return setupPromise;
  }

  setupPromise = (async () => {
    const [monaco, editorWorkerModule, jsonWorkerModule] = await Promise.all([
      import('monaco-editor'),
      import('monaco-editor/esm/vs/editor/editor.worker?worker'),
      import('monaco-editor/esm/vs/language/json/json.worker?worker'),
    ]);

    const EditorWorker = editorWorkerModule.default;
    const JsonWorker = jsonWorkerModule.default;

    (self as unknown as { MonacoEnvironment?: unknown }).MonacoEnvironment = {
      getWorker(_workerId: string, label: string) {
        if (label === 'json') {
          return new JsonWorker();
        }
        return new EditorWorker();
      },
    };

    loader.config({ monaco });
  })();

  return setupPromise;
}
