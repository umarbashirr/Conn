# Conn bar: three looks

`bar-options.html?opt=a|b|c&theme=dark|light` draws every state of each look
over a plain desktop: idle, a working step, a reply, a permission with two
more waiting, and a question. The screenshots beside this file are those six
pages.

| Look | What it is | Shots |
| --- | --- | --- |
| A, island | A black capsule floating under the top edge, the same in both themes. Grows into a rounded card. | `option-a-dark.png`, `option-a-light.png` |
| B, tab | A tab that hangs from the top edge in Conn's own sheet colour and theme. A need inside it is the chat's amber decision card. | `option-b-dark.png`, `option-b-light.png` |
| C, stack | One notification card per event, stacked under the top edge. | `option-c-dark.png`, `option-c-light.png` |

## Picked: B, the tab

- A need in the bar is the same amber card the chat and Home draw
  (`DECISION_CARD` in `perm-preview.jsx`): same heading, same chips, same
  command block. Answering it on the desktop looks like answering it in Conn.
- It follows the person's theme. A is black on a light desktop, which reads
  as another app's widget, and it is the look the idea came from.
- Joined to the screen edge, it grows down from where it already is. It
  never floats in a gap, so its box is the window's shape and nothing
  beside it takes clicks.
- One place for everything. C stacks a card per event, covers more of the
  screen as things pile up, and repeats what system notifications already
  do. B shows the most urgent thing and a count of the rest.
