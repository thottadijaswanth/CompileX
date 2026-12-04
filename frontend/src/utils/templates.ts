import type { FileSystemNode, LanguageId, Project } from '../types/ide';
import { createId } from './id';

interface StarterTemplate {
  projectName: string;
  files: Array<{
    path: string;
    name: string;
    folder?: string;
    content: string;
  }>;
}

const TEMPLATES: Record<LanguageId, StarterTemplate> = {
  c: {
    projectName: 'C Starter',
    files: [
      {
        path: 'main.c',
        name: 'main.c',
        content: `#include <stdio.h>

int main(void) {
    char name[64];
    printf("Enter your name: ");
    fflush(stdout);
    if (fgets(name, sizeof(name), stdin) != NULL) {
        printf("Hello from CompileX (C), %s", name);
    }
    return 0;
}
`,
      },
      {
        path: 'README.md',
        name: 'README.md',
        content: `# C Starter Project

Edit \`main.c\` or add more \`.c\` / \`.h\` files inside folders.
`,
      },
    ],
  },
  cpp: {
    projectName: 'C++ Starter',
    files: [
      {
        path: 'main.cpp',
        name: 'main.cpp',
        content: `#include <iostream>
#include <string>

int main() {
    std::string name;
    std::cout << "Enter your name: " << std::flush;
    std::getline(std::cin, name);
    std::cout << "Hello from CompileX (C++), " << name << "\\n";
    return 0;
}
`,
      },
      {
        path: 'include/math_utils.hpp',
        name: 'math_utils.hpp',
        folder: 'include',
        content: `#pragma once

inline int add(int a, int b) {
    return a + b;
}
`,
      },
    ],
  },
  java: {
    projectName: 'Java Starter',
    files: [
      {
        path: 'Main.java',
        name: 'Main.java',
        content: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        System.out.print("Enter your name: ");
        String name = sc.nextLine();
        System.out.println("Hello from CompileX (Java), " + name);
        sc.close();
    }
}
`,
      },
    ],
  },
  python: {
    projectName: 'Python Starter',
    files: [
      {
        path: 'main.py',
        name: 'main.py',
        content: `def greet(name: str) -> str:
    return f"Hello from CompileX (Python), {name}"


if __name__ == "__main__":
    user_name = input("Enter your name: ")
    print(greet(user_name))
`,
      },
      {
        path: 'utils/helpers.py',
        name: 'helpers.py',
        folder: 'utils',
        content: `def add(a: int, b: int) -> int:
    return a + b
`,
      },
    ],
  },
};

export function createStarterProject(
  language: LanguageId,
  customName?: string,
): { project: Project; nodes: FileSystemNode[] } {
  const now = Date.now();
  const projectId = createId();
  const template = TEMPLATES[language];
  const nodes: FileSystemNode[] = [];
  const folderMap = new Map<string, string>();
  const expandedFolderIds: string[] = [];

  for (const item of template.files) {
    let parentId: string | null = null;
    if (item.folder) {
      const existingFolderId = folderMap.get(item.folder);
      if (existingFolderId) {
        parentId = existingFolderId;
      } else {
        const folderId = createId();
        folderMap.set(item.folder, folderId);
        expandedFolderIds.push(folderId);
        nodes.push({
          id: folderId,
          projectId,
          parentId: null,
          name: item.folder,
          type: 'folder',
          createdAt: now,
          updatedAt: now,
        });
        parentId = folderId;
      }
    }

    nodes.push({
      id: createId(),
      projectId,
      parentId,
      name: item.name,
      type: 'file',
      content: item.content,
      createdAt: now,
      updatedAt: now,
    });
  }

  const firstFile = nodes.find((n) => n.type === 'file') ?? null;

  const project: Project = {
    id: projectId,
    name: customName?.trim() || template.projectName,
    defaultLanguage: language,
    activeFileId: firstFile ? firstFile.id : null,
    openTabIds: firstFile ? [firstFile.id] : [],
    expandedFolderIds,
    createdAt: now,
    updatedAt: now,
  };

  return { project, nodes };
}
