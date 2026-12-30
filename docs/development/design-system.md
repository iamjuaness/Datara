# Design system

The desktop app uses Tailwind CSS 4 for styles and Radix UI for accessible behavior.
We build our own components. We do not use a large component library.

## Tokens

`apps/desktop/src/styles.css` defines the tokens in `@theme`. Use the token names in classes, for example `bg-surface` or `text-text-muted`. Do not use raw colors in components.

| Token | Use |
| --- | --- |
| `bg` | Window background |
| `surface`, `surface-raised` | Panels, cards, hover states |
| `border` | Borders of panels and separators. They only decorate. |
| `control-border` | The border of a field or of another control. It has a contrast of 3:1 or more. |
| `text`, `text-muted` | Main and secondary text |
| `accent`, `accent-hover` | The background of a primary action with white text, and the icons |
| `accent-text` | Text and links with the color of the accent. Do not use `text-accent` for text: it has a low contrast in the dark theme. |
| `danger`, `danger-text` | Destructive actions and errors |
| `success` | Success states |
| `focus` | Focus outline |

The app has a light theme and a dark theme. The user can also follow the theme of Windows.
`styles.test.ts` reads the tokens and checks the contrast of each pair in the two themes: 4.5:1 for text, and 3:1 for controls and the focus.
Add a pair to this test when a component uses a new one.

The smallest text has 11 px. The smallest target has 24 by 24 px.
The focus outline has a space of 2 px around the element. In a container that hides its overflow, use the class `focus-inset`.
The app stops its animations when Windows asks for less motion.

## Components

The components are in `apps/desktop/src/components/ui/`. Import them from `components/ui`.

| Component | Use |
| --- | --- |
| `Button` | Actions. Variants: `primary`, `secondary`, `ghost`, `danger`. Sizes: `sm`, `md`. The default `type` is `button`. |
| `Card` | A panel with an optional title and description. |
| `TextField` | A text input with a label, a hint and an error. The error sets `aria-invalid`. |
| `CommandDialog` | The search with **Ctrl+K**: a combobox with a list of commands. |
| `Pane` | A pane at the side of a view. The user closes it and changes its width with the pointer or the arrows. Datara keeps the width with the title of the pane. |
| `Menu` | A menu of actions (Radix). |
| `Keys` | The keys of a shortcut. |
| `Dialog`, `DialogTrigger`, `DialogContent`, `DialogClose` | Modal dialogs (Radix). `DialogContent` needs a `title`. |

`features/workspace/views.ts` has the views of a project, and `shortcuts.ts` has the keyboard shortcuts. The navigation, the search and the list of the shortcuts read these tables, so add a view or a shortcut there.

## Rules

- Each interactive element must work with the keyboard and show the focus outline.
- Each input must have a visible label.
- Add a component only when a screen uses it.
- Move the components to `packages/ui` when a second app or package needs them.
