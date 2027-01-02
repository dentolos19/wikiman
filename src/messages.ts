import * as vscode from "vscode";
import { getCredentials, isInstalled } from "./accounts";
import { GitError } from "./git";
import { getDomain, getHost, getWikiPage, type Host } from "./hosts";
import { escapeLinks } from "./pages";
import { unlockWiki } from "./wiki";

type Problem = {
  /** What could not be done, such as `publish the wiki`. */
  action: string;
  /** The folder of a downloaded wiki. */
  directory?: string;
  error: unknown;
  name: string;
  retry: () => unknown;
};

export const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

export async function openAddress(address: string) {
  await vscode.env.openExternal(vscode.Uri.parse(address, true));
}

type Step = [message: string, button: string, onSelect: () => unknown];

/** Leads to the host's own command line tool, since Wikiman never signs in by itself. */
async function getSignInStep(host: Host, action: string): Promise<Step> {
  const { cli, cliPage, label } = host;
  const command = `${cli} auth login`;
  return (await isInstalled(host))
    ? [
        `Run "${command}" in a terminal to ${action}, then try again.`,
        "Copy Command",
        () => vscode.env.clipboard.writeText(command),
      ]
    : [
        `Install the ${label} CLI and run "${command}" to ${action}, then try again.`,
        `Get ${label} CLI`,
        () => openAddress(cliPage),
      ];
}

export async function showSignIn(host: Host) {
  const [message, button, onSelect] = await getSignInStep(host, `sign in to ${host.label}`);
  if ((await vscode.window.showInformationMessage(message, button)) === button) {
    await onSelect();
  }
}

/** Explains what went wrong, with the one step that fixes it. */
export async function showProblem({ action, directory, error, name, retry }: Problem) {
  const kind = error instanceof GitError ? error.kind : "unknown";
  if (kind === "cancelled") {
    return;
  }

  const host = getHost(name);
  const { label } = host;
  const [message, button, onSelect] = await getProblem();
  const isEmpty = kind === "notFound" && !directory;
  const answer = isEmpty
    ? await vscode.window.showInformationMessage(escapeLinks(message), button)
    : await vscode.window.showErrorMessage(escapeLinks(message), button, "Show Log");
  if (answer === "Show Log") {
    await vscode.commands.executeCommand("wikiman.showLog");
  } else if (answer) {
    await onSelect();
  }

  async function getProblem(): Promise<Step> {
    switch (kind) {
      case "auth":
        if (!(await getCredentials(host, getDomain(name)))) {
          return getSignInStep(host, action);
        }
        return [
          `${label} didn't let your account ${action}. Check that you can edit ${name}.`,
          `Open on ${label}`,
          () => openAddress(getWikiPage(name)),
        ];
      case "missing":
        return [
          "Wikiman needs Git. Install it, then try again.",
          "Get Git",
          () => openAddress("https://git-scm.com/downloads"),
        ];
      case "locked":
        return [
          `Couldn't ${action}, because another program is using the wiki. If nothing is, unlock it.`,
          "Unlock and Try Again",
          async () => {
            if (directory) {
              await unlockWiki(directory);
            }
            await retry();
          },
        ];
      case "notFound":
        if (directory) {
          return [
            `${label} can't find the wiki of ${name}. It may be gone, or your account can't see it.`,
            `Open on ${label}`,
            () => openAddress(getWikiPage(name)),
          ];
        }
        return [
          `${name} has no wiki pages yet. Create the first one on ${label}, then try again.`,
          "Create First Page",
          async () => {
            await openAddress(getWikiPage(name));
            // The wiki only exists once it has a page, so continue here after that.
            const button = "Open Wiki";
            const next = `Saved the first page of ${name}? Then open its wiki.`;
            if ((await vscode.window.showInformationMessage(next, button)) === button) {
              await retry();
            }
          },
        ];
      case "offline":
        return [`Can't reach ${label}. Check your connection, then try again.`, "Try Again", retry];
      case "rejected":
        return [`${label} refused your changes. The log has the reason.`, "Try Again", retry];
      case "sameName":
        return [
          `${error instanceof Error ? error.message : ""} Rename one on ${label}, then try again.`,
          `Open on ${label}`,
          () => openAddress(getWikiPage(name)),
        ];
      default: {
        // Git puts the reason after one of these words.
        const text = error instanceof Error ? error.message : String(error);
        const reason = /^(?:error|fatal): (.+)$/m.exec(text)?.[1];
        return [`Couldn't ${action}.${reason ? ` ${reason}` : ""}`, "Try Again", retry];
      }
    }
  }
}
