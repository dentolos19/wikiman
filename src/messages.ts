import * as vscode from "vscode";
import { GitError } from "./git";
import { getSession } from "./github";
import { escapeLinks } from "./pages";
import { getWikiPage } from "./wiki";

type Problem = {
  /** What could not be done, such as `publish the wiki`. */
  action: string;
  error: unknown;
  name: string;
  retry: () => unknown;
};

export const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

export async function openAddress(address: string) {
  await vscode.env.openExternal(vscode.Uri.parse(address, true));
}

/** Explains what went wrong, with the one step that fixes it. */
export async function showProblem({ action, error, name, retry }: Problem) {
  const kind = error instanceof GitError ? error.kind : "unknown";
  if (kind === "cancelled") {
    return;
  }

  const isSignedIn = kind !== "auth" || (await getSession()) !== undefined;
  const [message, button, onSelect] = getProblem();
  const answer =
    kind === "notFound"
      ? await vscode.window.showInformationMessage(escapeLinks(message), button)
      : await vscode.window.showErrorMessage(escapeLinks(message), button, "Show Log");
  if (answer === "Show Log") {
    await vscode.commands.executeCommand("wikiman.showLog");
  } else if (answer) {
    await onSelect();
  }

  function getProblem(): [string, string, () => unknown] {
    switch (kind) {
      case "auth":
        if (!isSignedIn) {
          return [
            `Sign in to GitHub to ${action}.`,
            "Sign In",
            async () => (await getSession({ createIfNone: true })) && retry(),
          ];
        }
        return [
          `GitHub didn't let your account ${action}. Check that you can edit ${name}.`,
          "Sign In Again",
          async () => (await getSession({ forceNewSession: true })) && retry(),
        ];
      case "missing":
        return [
          "Wikiman needs Git. Install it, then try again.",
          "Get Git",
          () => openAddress("https://git-scm.com/downloads"),
        ];
      case "notFound":
        return [
          `${name} has no wiki pages yet. Create the first one on GitHub, then try again.`,
          "Create First Page",
          () => openAddress(getWikiPage(name)),
        ];
      case "offline":
        return ["Can't reach GitHub. Check your connection, then try again.", "Try Again", retry];
      case "rejected":
        return ["GitHub refused your changes. The log has the reason.", "Try Again", retry];
      default: {
        // Git puts the reason after one of these words.
        const text = error instanceof Error ? error.message : String(error);
        const reason = /^(?:error|fatal): (.+)$/m.exec(text)?.[1];
        return [`Couldn't ${action}.${reason ? ` ${reason}` : ""}`, "Try Again", retry];
      }
    }
  }
}
