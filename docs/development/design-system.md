# Design system

The desktop app uses Tailwind CSS 4 for styles and Radix UI for accessible behavior.
We build our own components. We do not use a large component library.

## Tokens

`apps/desktop/src/styles.css` defines the tokens in `@theme`. Use the token names in classes, for example `bg-surface` or `text-text-muted`. Do not use raw colors in components.

| Token | Use |
| --- | --- |
| `bg` | Window background |
| `surface`, `surface-raised` | Panels, cards, hover states |
| `border` | Borders and separators |
| `text`, `text-muted` | Main and secondary text |
| `accent`, `accent-hover` | Primary actions |
| `danger`, `danger-text` | Destructive actions and errors |
| `success` | Success states |
| `focus` | Focus outline |

The app has a dark theme only.

## Components

The components are in `apps/desktop/src/components/ui/`. Import them from `components/ui`.

| Component | Use |
| --- | --- |
| `Button` | Actions. Variants: `primary`, `secondary`, `ghost`, `danger`. Sizes: `sm`, `md`. The default `type` is `button`. |
| `Card` | A panel with an optional title and description. |
| `TextField` | A text input with a label, a hint and an error. The error sets `aria-invalid`. |
| `Dialog`, `DialogTrigger`, `DialogContent`, `DialogClose` | Modal dialogs (Radix). `DialogContent` needs a `title`. |

`components/layout/AppShell` is the window layout: sidebar, content and status bar.

## Rules

- Each interactive element must work with the keyboard and show the focus outline.
- Each input must have a visible label.
- Add a component only when a screen uses it.
- Move the components to `packages/ui` when a second app or package needs them.
