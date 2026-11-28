# Design System

Wikiman has no custom views or webviews. Its interface is built entirely from native VS Code components, so it follows the user's theme.

## Components

- **Commands**: Contributed under the `Wikiman` category with Title Case titles, such as `Wikiman: Open Wiki`.
- **Quick Picks**: Repository selection uses the repository's full name as the label, its description as the detail, and the `github` codicon. The commit mode picker uses the `git-commit` and `git-pull-request` codicons, with `Recommended` and `Advanced` descriptions.
- **Input Boxes**: The commit message prompt uses a placeholder ending in an ellipsis, such as `Enter a commit message...`.
- **Notifications**: Information and error messages are short sentences, often ending in an exclamation mark. Follow-up actions are offered as message buttons, such as `Open Wiki`.
- **Terminal**: Git commands run visibly in the active terminal so the user can follow and answer prompts.

## Branding

- **Icon**: [`public/icon.png`](public/icon.png), a wiki page with a pen, by Freepik.
- **Colors**: Lavender `#e3e7f4`, slate `#3f3f4c`, and gray-blue `#8f99b2`, with red, yellow, and green accents from the icon, used in the README banner.
