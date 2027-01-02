# Design System

Wikiman has no webviews. Its interface is built entirely from native VS Code components, so it follows the user's theme and [VS Code's UX guidelines](https://code.visualstudio.com/api/ux-guidelines/overview).

## Components

- **Views**: The Wikiman container in the Activity Bar holds two views. **Pages** only shows in a wiki's window. **Wikis** shows everywhere, and starts collapsed below Pages.
- **Pages**: Show titles instead of file names. A change shows as a word after the title, such as `Edited`, and a color, so it never depends on color alone. Colors come from the Git extension, or from the `wikiman.*` colors in Restricted Mode, where that extension is off.
- **View Message**: One sentence above the pages for a state that lasts, such as being offline or in the middle of a merge.
- **Welcome Views**: One or two sentences and one button, also when a wiki can't be read.
- **Status Bar**: One item, `Publish 3 Changes`, only while there is something to publish or something running.
- **Commands**: Contributed under the `Wikiman` category with Title Case titles. Titles end in an ellipsis when they ask for more, such as `New Page...`. Commands that need a page or wiki stay out of the Command Palette.
- **Quick Picks**: Wikis on this computer come first and work offline. Each host has its own section. Loading, signing in, and trying again are items in it, and stay visible whatever the user typed.
- **Input Boxes**: Check the value while the user types. The description for publishing is filled in, so <kbd>Enter</kbd> is enough.
- **Notifications**: Only for the result of something the user started, with the next step as a button. Keep them under 60 characters unless they have a button, because VS Code cuts off the rest. Errors also offer `Show Log`.
- **Dialogs**: Modal, only before something is lost or when the user has to pick a side. The button names the action, such as `Discard`.
- **Progress**: In the view and the status bar. Downloading uses a notification that can be canceled, since no wiki window is open yet.

## Writing

- Say what happened, then what to do. Use sentences without exclamation marks.
- Say `publish`, `page`, and `this computer`, and leave Git words, such as push and clone, to the log. `Commit`, `merge`, and `conflict` stay, because VS Code and the websites show them too.
- Call the website by its name, such as GitHub or GitLab, when the wiki is known, and write `published` or `online` when it is not.
- Closing a dialog or an input box is a choice, so it needs no message.

## Branding

- **Icon**: [`public/icon.png`](public/icon.png), a wiki page with a pencil, made from [`public/icon.svg`](public/icon.svg).
- **View Icon**: [`public/view.svg`](public/view.svg), a page and a pen as a 24-pixel outline in one color, which VS Code tints.
- **Colors**: Lavender `#e3e7f4`, slate `#3f3f4c`, and gray-blue `#8f99b2`, with the yellow of the pencil as the accent, used in the icon and the README banner.
