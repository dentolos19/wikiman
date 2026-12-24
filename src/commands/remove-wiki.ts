import * as vscode from "vscode";
import { count } from "../messages";
import { listWikis, removeWiki, type StoredWiki } from "../store";
import { hasOtherWork } from "../wiki";
import { countChanges, getLocalGit, openWikiByName, type StoreContext } from "./open-wiki";

async function describeLoss(wikis: StoredWiki[]) {
  const counts = await Promise.all(wikis.map(({ directory }) => countChanges(directory)));
  if (counts.includes(undefined)) {
    return "Changes that you haven't published will be lost.";
  }
  const total = counts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const others = await Promise.all(
    wikis.map(async ({ directory }) => hasOtherWork(await getLocalGit(directory)).catch(() => true)),
  );
  const other = "files or commits that Wikiman doesn't publish";
  if (total > 0) {
    const also = others.includes(true) ? `, and so will ${other}` : "";
    return `${count(total, "change")} that you haven't published will be lost${also}.`;
  }
  return others.includes(true)
    ? `Every page is published, but ${other} will be lost.`
    : "Everything is published, so nothing will be lost.";
}

async function confirm(message: string, wikis: StoredWiki[], button: string) {
  const detail = `${await describeLoss(wikis)} The wiki on GitHub stays as it is.`;
  return (await vscode.window.showWarningMessage(message, { detail, modal: true }, button)) === button;
}

/** Removes one wiki, and downloads it again when asked to. */
export async function removeStoredWiki(context: StoreContext, wiki: StoredWiki, again = false) {
  if (wiki.name === context.openName) {
    const button = "Close Wiki";
    const message = `${wiki.name} is open in this window. Close it first.`;
    if ((await vscode.window.showInformationMessage(message, button)) === button) {
      await vscode.commands.executeCommand("workbench.action.closeFolder");
    }
    return;
  }

  const confirmed = again
    ? await confirm(`Replace ${wiki.name} with a new download?`, [wiki], "Download Again")
    : await confirm(`Remove ${wiki.name} from this computer?`, [wiki], "Remove");
  if (confirmed && again) {
    await openWikiByName(context, wiki.name, { replace: true });
  } else if (confirmed) {
    await remove(context, [wiki]);
  }
}

export async function removeAllWikis(context: StoreContext) {
  const stored = await listWikis(context.storePath);
  const wikis = stored.filter(({ name }) => name !== context.openName);
  if (wikis.length === 0) {
    vscode.window.showInformationMessage(
      stored.length > 0 ? "Only the wiki in this window is on this computer." : "There are no wikis on this computer.",
    );
    return;
  }

  const message =
    wikis.length === 1
      ? `Remove ${wikis[0].name} from this computer?`
      : `Remove all ${wikis.length} ${stored.length > wikis.length ? "other " : ""}wikis from this computer?`;
  if (await confirm(message, wikis, "Remove")) {
    await remove(context, wikis);
  }
}

async function remove({ log, storePath }: StoreContext, wikis: StoredWiki[]) {
  try {
    for (const { name } of wikis) {
      await removeWiki(storePath, name);
    }
  } catch (error) {
    log.error(error instanceof Error ? error : String(error));
    vscode.window.showErrorMessage("Couldn't remove every wiki. Close the windows that have one open, then try again.");
  } finally {
    await vscode.commands.executeCommand("wikiman.refreshWikis");
  }
}
