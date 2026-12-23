import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as vscode from "vscode";

const execFileAsync = promisify(execFile);

export async function runGit(directory: string, ...args: string[]) {
  const { stdout } = await execFileAsync("git", ["-C", directory, ...args]);
  return stdout;
}

/** Runs Git in the terminal, without a shell, and rejects unless it succeeds. */
export function runGitTask(directory: string, ...args: string[]) {
  const task = new vscode.Task(
    { type: "process" },
    vscode.TaskScope.Workspace,
    `git ${args[0]}`,
    "Wikiman",
    new vscode.ProcessExecution("git", args, { cwd: directory }),
  );
  task.presentationOptions = { showReuseMessage: false };

  return new Promise<void>((resolve, reject) => {
    const isTask = (other: vscode.Task) => other.source === task.source && other.name === task.name;
    const finish = (exitCode?: number) => {
      for (const listener of listeners) {
        listener.dispose();
      }
      if (exitCode === 0) {
        resolve();
      } else {
        reject(new Error(`Check the terminal to see why "${task.name}" failed.`));
      }
    };
    const listeners = [
      vscode.tasks.onDidEndTaskProcess((event) => isTask(event.execution.task) && finish(event.exitCode)),
      // Git never started if the task ends without a process.
      vscode.tasks.onDidEndTask((event) => isTask(event.execution.task) && finish()),
    ];
    vscode.tasks.executeTask(task).then(undefined, () => finish());
  });
}
