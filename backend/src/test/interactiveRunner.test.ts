import { describe, expect, it } from 'vitest';
import { LocalInteractiveRunner } from '../execution/LocalInteractiveRunner.js';
import type { ExecutionLimits, InteractiveStatus } from '../types/execution.js';

const LIMITS: ExecutionLimits = {
  timeoutMs: 4000,
  compileTimeoutMs: 15000,
  maxOutputBytes: 32 * 1024,
  maxFiles: 20,
  maxTotalSourceBytes: 256 * 1024,
  maxStdinBytes: 16 * 1024,
};

describe('LocalInteractiveRunner', () => {
  const runner = new LocalInteractiveRunner(LIMITS);

  it('streams stdout and accepts multiple sequential stdin inputs in Python', async () => {
    let output = '';
    let sentFirst = false;
    let sentSecond = false;

    const exitResult = await new Promise<{ status: InteractiveStatus; exitCode: number | null }>(
      (resolve) => {
        void runner
          .startSession(
            {
              language: 'python',
              files: [
                {
                  path: 'main.py',
                  content: `name = input("First: ")
city = input("Second: ")
print(f"Hello {name} from {city}")`,
                },
              ],
            },
            {
              onStatus: () => undefined,
              onStdout: (chunk) => {
                output += chunk;
                if (!sentFirst && output.includes('First: ')) {
                  sentFirst = true;
                  handle?.writeStdin('Alice\n');
                } else if (!sentSecond && output.includes('Second: ')) {
                  sentSecond = true;
                  handle?.writeStdin('Bengaluru\n');
                }
              },
              onStderr: (chunk) => {
                output += chunk;
              },
              onExit: (res) => resolve({ status: res.status, exitCode: res.exitCode }),
            },
          )
          .then((h) => {
            handle = h;
          });
        let handle: Awaited<ReturnType<typeof runner.startSession>> | null = null;
      },
    );

    expect(exitResult.status).toBe('completed');
    expect(exitResult.exitCode).toBe(0);
    expect(output).toContain('Hello Alice from Bengaluru');
  });

  it('supports interactive stdin in Java and stopping a waiting session', async () => {
    let javaOut = '';
    let sentName = false;

    const javaExit = await new Promise<InteractiveStatus>((resolve) => {
      let handle: Awaited<ReturnType<typeof runner.startSession>> | null = null;
      void runner
        .startSession(
          {
            language: 'java',
            files: [
              {
                path: 'Main.java',
                content: `import java.util.Scanner;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        System.out.print("Name: ");
        System.out.flush();
        String n = sc.nextLine();
        System.out.println("Hi " + n);
    }
}`,
              },
            ],
          },
          {
            onStatus: () => undefined,
            onStdout: (chunk) => {
              javaOut += chunk;
              if (!sentName && javaOut.includes('Name: ')) {
                sentName = true;
                handle?.writeStdin('CompileX\n');
              }
            },
            onStderr: () => undefined,
            onExit: (res) => resolve(res.status),
          },
        )
        .then((h) => {
          handle = h;
        });
    });

    expect(javaExit).toBe('completed');
    expect(javaOut).toContain('Hi CompileX');

    // Verify stop() terminates a program waiting indefinitely for input
    const stopStatus = await new Promise<InteractiveStatus>((resolve) => {
      let handle: Awaited<ReturnType<typeof runner.startSession>> | null = null;
      void runner
        .startSession(
          {
            language: 'python',
            files: [{ path: 'main.py', content: 'x = input("Waiting: ")' }],
          },
          {
            onStatus: () => undefined,
            onStdout: (chunk) => {
              if (chunk.includes('Waiting:')) {
                void handle?.stop();
              }
            },
            onStderr: () => undefined,
            onExit: (res) => resolve(res.status),
          },
        )
        .then((h) => {
          handle = h;
        });
    });

    expect(stopStatus).toBe('stopped');
  });
});
