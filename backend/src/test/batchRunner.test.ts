import { describe, expect, it } from 'vitest';
import { LocalBatchRunner } from '../execution/LocalBatchRunner.js';
import type { ExecutionLimits } from '../types/execution.js';

const LIMITS: ExecutionLimits = {
  timeoutMs: 3000,
  compileTimeoutMs: 15000,
  maxOutputBytes: 16 * 1024,
  maxFiles: 20,
  maxTotalSourceBytes: 256 * 1024,
  maxStdinBytes: 32 * 1024,
};

describe('LocalBatchRunner (C, C++, Java, Python)', () => {
  const runner = new LocalBatchRunner(LIMITS);

  it('compiles and executes C with stdin', async () => {
    const res = await runner.executeBatch({
      language: 'c',
      files: [
        {
          path: 'main.c',
          content: `#include <stdio.h>
int main(void) {
    int a, b;
    if (scanf("%d %d", &a, &b) == 2) {
        printf("SUM=%d\\n", a + b);
    }
    return 0;
}`,
        },
      ],
      stdin: '7 13\n',
    });

    expect(res.status).toBe('completed');
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe('SUM=20');
  });

  it('compiles and executes multi-file C++ with header', async () => {
    const res = await runner.executeBatch({
      language: 'cpp',
      files: [
        {
          path: 'include/math.hpp',
          content: `inline int mul(int x, int y) { return x * y; }`,
        },
        {
          path: 'main.cpp',
          content: `#include <iostream>
#include "include/math.hpp"
int main() {
    int a, b;
    std::cin >> a >> b;
    std::cout << mul(a, b) << "\\n";
    return 0;
}`,
        },
      ],
      stdin: '6 7\n',
    });

    expect(res.status).toBe('completed');
    expect(res.stdout.trim()).toBe('42');
  });

  it('compiles and executes multi-file Java', async () => {
    const res = await runner.executeBatch({
      language: 'java',
      files: [
        {
          path: 'Helper.java',
          content: `public class Helper {
    public static String greet(String s) {
        return "Hi " + s;
    }
}`,
        },
        {
          path: 'Main.java',
          content: `import java.util.Scanner;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        String name = sc.nextLine();
        System.out.println(Helper.greet(name));
    }
}`,
        },
      ],
      stdin: 'CompileX\n',
    });

    expect(res.status).toBe('completed');
    expect(res.stdout.trim()).toBe('Hi CompileX');
  });

  it('executes multi-file Python and strips host secrets from env', async () => {
    process.env.COMPILEX_TEST_SECRET = 'do_not_leak';
    try {
      const res = await runner.executeBatch({
        language: 'python',
        files: [
          {
            path: 'utils/calc.py',
            content: `def add(a, b): return a + b`,
          },
          {
            path: 'main.py',
            content: `import os
from utils.calc import add
a, b = map(int, input().split())
print(add(a, b))
print("SECRET_PRESENT=" + str("COMPILEX_TEST_SECRET" in os.environ))`,
          },
        ],
        stdin: '10 25\n',
      });

      expect(res.status).toBe('completed');
      expect(res.stdout.replace(/\r/g, '').trim()).toBe('35\nSECRET_PRESENT=False');
    } finally {
      delete process.env.COMPILEX_TEST_SECRET;
    }
  });

  it('reports compilation errors, runtime errors, timeouts, and output caps', async () => {
    const compileErr = await runner.executeBatch({
      language: 'c',
      files: [{ path: 'main.c', content: 'int main() { broken_syntax }' }],
    });
    expect(compileErr.status).toBe('compilation_error');
    expect(compileErr.compileOutput.length).toBeGreaterThan(0);

    const runtimeErr = await runner.executeBatch({
      language: 'python',
      files: [{ path: 'main.py', content: 'raise RuntimeError("boom")' }],
    });
    expect(runtimeErr.status).toBe('runtime_error');
    expect(runtimeErr.stderr).toContain('boom');

    const timeoutRes = await runner.executeBatch({
      language: 'python',
      files: [{ path: 'main.py', content: 'while True:\n    pass' }],
      timeoutMs: 700,
    });
    expect(timeoutRes.status).toBe('timeout');

    const floodRes = await runner.executeBatch({
      language: 'python',
      files: [{ path: 'main.py', content: 'while True:\n    print("A" * 512)' }],
      timeoutMs: 2500,
    });
    expect(floodRes.status).toBe('output_limit_exceeded');
    expect(floodRes.truncated).toBe(true);
  });
});
