# Problem Notes

An Obsidian plugin with four small features:

1. **Tap-to-reveal `***` notes** — turns notes that use a `***` separator into
   problem/answer cards in reading mode.
2. **One-tap AnkiDroid sync** — a button in every note's header (and the
   ribbon) that fires a deep link to a companion Android app.
3. **Split into a new Problem Note** — the scissors button in a note's header
   (also a command and an editor-menu item) moves the selection, or
   everything from the cursor's line to the end, into a new note beside it.
4. **Perspirate a passage** — in editing mode select text or place the
   cursor in a paragraph. Use the editor menu or command palette, choose
   Criticise or Explore, then paste the copied request into a host with
   Perspirator. The clipboard contains the relative path, line, exact
   excerpt and request. This does not send data or write to the note.
   If the host sees an older revision, wait for vault delivery and recheck.

The reading-mode renderer targets desktop and mobile. Rendering and syncing
**never modify your notes**. Splitting is the one command that does, and only
when you run it: see "Splitting a note" below.
The Android custom-URI handoff has been verified on device; see the delivery
check below for its scope.

## Splitting a note

Refining a Problem Note often means cutting a second idea out of it. Put the
cursor on the line where the second idea starts (or select the text) and tap
the scissors. Name the new note; it opens with the cursor on the side that
is still missing.

- The child starts from the vault's `Templates/Problem Note.md`. The selection
  goes on the corresponding side of the template's divider. The original
  divider must stay in place. A later, separate problem with its own divider
  can move both sides together.
- The child inherits the original's deck and Anki exclusions. Its `up:` and
  `criticisms:` come from the template, and its card ID starts empty.
- A link to the child is left where the text was (a setting turns this off).
  The child is created first. If the source changes in the meantime, the
  plugin leaves it intact and names the new note so you can reconcile them.

`split_note.ts` holds the text handling and `split-note-test.mjs` its cases
(`npm run test:split`, part of `npm run build`). Verified on 2026-11-11 in
Obsidian on Windows and on Android.

## The `***` convention

A note containing a line whose trimmed content is `***` is structurally a
*Problem Note* when that line is outside a triple-backtick code fence:

- Everything **above** `***` is the problem / question.
- Everything **below** `***` is the current best answer.

```markdown
What did Popper mean by "all observation is theory-laden"?

Some context for the problem...

***

The best current answer goes here, with [[wikilinks]] and **formatting**
fully working.
```

Only the **first** qualifying `***` line defines the split; anything after it is
all "answer side". A fenced `***` example is not a separator. Empty sides are accepted. Interest owns Anki eligibility, deck selection, and withdrawals.

When Obsidian supplies source-section information, the Markdown source decides
whether a rendered horizontal rule came from `***`; `---`, `___`, and `* * *`
remain ordinary rules. The selected rendered rule must correspond to the authored separator in that
section. With missing or ambiguous source/DOM correspondence, content remains
plain and visible; an unrelated horizontal rule never authorises hiding it.

### Feature 1 — what you see

In **reading mode**:

- The problem (above `***`) renders normally.
- The `***` separator becomes a **Reveal conjecture** control.
- The answer (below `***`) is hidden until you tap the bar; tapping again hides
  it. All normal Markdown — wikilinks, formatting, embeds — keeps working,
  because the plugin reorganizes already-rendered elements rather than
  re-parsing Markdown.

In **editing mode** (Live Preview / source) the note is shown raw and untouched.
This is intentional: the renderer runs in reading mode only.

You can turn this off in **Settings → Problem Notes → Enable tap-to-reveal for
`***` notes** for plain rendering. Reopen a note for the change to take effect.

### Feature 2 — the Sync button

A **sync** icon in each note's header, the left ribbon (tooltip *"Sync to
AnkiDroid"*) and a command palette entry of the same name all save the open
note and fire the URI:

```
interest://sync-anki
```

That custom scheme is registered by the separate **Interest** Android app,
which syncs every note changed since the last sync and hands back to
AnkiDroid. The command *"Sync whole vault to AnkiDroid"* fires
`interest://sync-anki?all=1` after saving. If saving fails, the plugin
names the note and stops the handoff. The plugin saves and opens the
URI — it does not talk to Anki, sync anything, or touch Anki state. Without a
companion app registered to that scheme, the button does nothing. Verified on
Android (2026-11-08): one tap in the header returns to AnkiDroid in about
1.3–1.6 s.

## Manual installation

1. Build the plugin (see below) or grab `main.js`, `manifest.json`, and
   `styles.css` from a release.
2. Copy those three files into your vault at:

   ```
   <your vault>/.obsidian/plugins/problem-notes/
   ```

   (Create the `problem-notes` folder if it doesn't exist.)
3. In Obsidian: **Settings → Community plugins**, make sure *Restricted mode* is
   off, then enable **Problem Notes**.

## Building from source

Requires Node.js and npm.

```bash
npm install      # install dependencies
npm run dev      # watch + rebuild during development
npm run build    # type-check + produce a minified main.js for release
```

The build bundles everything into a single `main.js` via esbuild.

## License

MIT
