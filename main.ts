import {
	App,
	Editor,
	getFrontMatterInfo,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	MarkdownView,
	Modal,
	Notice,
	parseYaml,
	Plugin,
	PluginSettingTab,
	Setting,
	stringifyYaml,
	TFile,
} from "obsidian";
import { findAuthoredSeparator } from "./render_separator";
import { passage, request } from "./passage";
import { bodyStart, childProperties, splitProblemNote, titleProblem } from "./split_note";

/**
 * The companion "Interest" Android app registers this URI as its AnkiDroid
 * sync entry point. It syncs every note changed since the last sync (by
 * anyone, on any device) and hands back to AnkiDroid; `?all=1` syncs the
 * whole vault. This plugin only asks the OS to open the URI; it never talks
 * to Anki itself.
 */
const SYNC_URI = "interest://sync-anki";
const SPLIT_TEMPLATE = "Templates/Problem Note.md";

/**
 * The first line whose trimmed Markdown source is "***", outside a
 * triple-backtick code fence, is the problem/answer separator.
 *
 * An <hr> is NOT that signal. Obsidian renders `---`, `___` and `* * *` as <hr>
 * as well, and the vault uses `---` as an ordinary thematic break — so treating
 * the first <hr> as the separator, which this plugin did until 2026-08-05, hid
 * the contents of 39 book and plan notes behind a reveal bar and split several
 * real Problem Notes at the wrong place. The rendered <hr> narrows the search;
 * the Markdown source decides.
 */
interface ProblemNotesSettings {
	enableReveal: boolean;
	/** Leave a link to the new note where the split-off text was. */
	linkAfterSplit: boolean;
}

const DEFAULT_SETTINGS: ProblemNotesSettings = {
	enableReveal: true,
	linkAfterSplit: true,
};

export default class ProblemNotesPlugin extends Plugin {
	settings!: ProblemNotesSettings;

	async onload() {
		await this.loadSettings();

		// ── Feature 1: tap-to-reveal rendering of *** notes ──────────────────
		// registerMarkdownPostProcessor runs in READING MODE ONLY (not Live
		// Preview / source mode), which is exactly what we want: editing a note
		// shows the raw text untouched, reading it shows the reveal card.
		this.registerMarkdownPostProcessor((el, ctx) =>
			this.renderProblemNote(el, ctx)
		);

		// Cold-start fix: on app launch Obsidian restores and paints the
		// already-open note BEFORE this onload registers the post-processor, so
		// that first-painted note never gets a RevealRenderChild and renders
		// without tap-to-reveal until a manual toggle forces a re-render. Once
		// the workspace has finished restoring its layout, force every open
		// markdown view to re-render so the post-processor runs on them too.
		this.app.workspace.onLayoutReady(() => this.rerenderOpenMarkdownViews());

		// ── Feature 2: one-tap AnkiDroid sync ────────────────────────────────
		this.addRibbonIcon("sync", "Sync to AnkiDroid", () => this.fireSyncUri());

		// One tap from the note itself: in the edit cycle the note is what is on
		// screen, and the ribbon sits behind a menu on mobile.
		this.app.workspace.onLayoutReady(() => this.addSyncActions());
		this.registerEvent(
			this.app.workspace.on("layout-change", () => this.addSyncActions()),
		);

		this.addCommand({
			id: "sync-to-ankidroid",
			name: "Sync to AnkiDroid",
			callback: () => this.fireSyncUri(),
		});

		this.addCommand({
			id: "sync-vault-to-ankidroid",
			name: "Sync whole vault to AnkiDroid",
			callback: () => this.fireSyncUri(true),
		});

		// ── Feature 3: split a note in two ───────────────────────────────────
		// Refining a Problem Note often means cutting a second idea out of it.
		// The selection moves; with nothing selected, everything from the
		// cursor's line to the end moves, so a phone needs one tap, not a
		// text selection.
		this.addCommand({
			id: "split-into-new-problem-note",
			name: "Split into a new Problem Note",
			editorCheckCallback: (checking, editor, ctx) => {
				const file = ctx.file;
				if (!file || file.extension !== "md") return false;
				if (!checking) this.splitNote(editor, file);
				return true;
			},
		});
		this.addCommand({
			id: "perspirate-passage",
			name: "Perspirate a passage",
			editorCallback: (editor, info) => {
				if (info.file) this.perspirate(editor, info.file);
			},
		});
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor, info) => {
				const file = info.file;
				if (!file || file.extension !== "md") return;
				menu.addItem(item => item.setTitle("Perspirate a passage").setIcon("scan-text")
					.onClick(() => this.perspirate(editor, file)));
				menu.addItem((item) =>
					item
						.setTitle("Split into a new Problem Note")
						.setIcon("scissors")
						.onClick(() => this.splitNote(editor, file)),
				);
			}),
		);

		this.addSettingTab(new ProblemNotesSettingTab(this.app, this));
	}

	private perspirate(editor: Editor, file: TFile) {
		const path = file.path;
		const source = editor.getValue();
		const focus = passage(source, editor.getCursor("from").line, editor.getSelection());
		if (!focus) return new Notice("Select some text in the note or place the cursor in a paragraph.");
		const modal = new Modal(this.app);
		modal.setTitle("Perspirate a passage");
		const body = modal.contentEl;
		body.createEl("small", { text: path + " · Line " + focus.line });
		const preview = body.createEl("blockquote", { text: focus.quote });
		preview.style.cssText = "white-space:pre-wrap;overflow:auto;max-height:30vh;overflow-wrap:anywhere";
		body.createEl("p", { text: "Copy the excerpt and a request, then paste into a chat with Perspirator. Nothing is sent here." });
		for (const [label, mode, detail] of [
			["Criticise", "Criticise this passage", "Which step might fail?"],
			["Explore", "Explore the consequences of this conjecture", "Suppose it holds. What changes elsewhere?"],
		]) {
			const text = request(path, focus, mode);
			new Setting(body).setName(label).setDesc(detail).addButton(button =>
				button.setButtonText("Copy").onClick(async () => {
					if (file.path !== path || source !== editor.getValue()) {
						modal.close();
						return new Notice("The note changed. Select the passage again.");
					}
					try {
						await navigator.clipboard.writeText(text);
						modal.close();
						new Notice("Copied. Paste into your Perspirator chat.");
					} catch {
						const field = body.createEl("textarea");
						field.value = text;
						field.readOnly = true;
						field.select();
						new Notice("Use Copy on the selected request.");
					}
				}));
		}
		modal.open();
	}

	/**
	 * The edit cycle of a review session: a card looked wrong, its note was
	 * opened from AnkiDroid and changed here. Interest syncs whatever changed
	 * since the last sync, so the open editor is saved first: Obsidian writes
	 * edits to disk on a short delay, and Interest reads files, not editors.
	 */
	async fireSyncUri(
		all = false,
		view = this.app.workspace.getActiveViewOfType(MarkdownView),
	) {
		const file = view?.file;
		try {
			if (view && file?.extension === "md") await view.save();
		} catch (error) {
			console.error("Problem Notes: could not save before syncing", error);
			new Notice(`Couldn't save “${file?.basename}”. Save the note and try syncing again.`);
			return;
		}
		window.open(all ? `${SYNC_URI}?all=1` : SYNC_URI);
	}

	private readonly withSyncAction = new WeakSet<MarkdownView>();

	/** Adds the sync button to each open note's header, once per view. */
	private addSyncActions() {
		this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
			const view = leaf.view;
			if (!(view instanceof MarkdownView) || this.withSyncAction.has(view)) return;
			this.withSyncAction.add(view);
			view.addAction("refresh-cw", "Sync to AnkiDroid", () => this.fireSyncUri(false, view));
			view.addAction("scissors", "Split into a new Problem Note", () => {
				if (view.getMode() !== "source") {
					new Notice("Switch to editing mode and place the cursor where the new note starts.");
					return;
				}
				if (view.file) this.splitNote(view.editor, view.file);
			});
		});
	}

	/**
	 * Moves the selection, or everything from the cursor's line to the end,
	 * into a new note beside this one. The new note is created before the
	 * source changes, so a failure can leave the text in both notes but never
	 * in neither.
	 */
	async splitNote(editor: Editor, file: TFile) {
		const source = editor.getValue();
		const selected = editor.somethingSelected();
		const from = selected
			? editor.posToOffset(editor.getCursor("from"))
			: editor.posToOffset({ line: editor.getCursor().line, ch: 0 });
		const to = selected ? editor.posToOffset(editor.getCursor("to")) : source.length;
		const sourcePath = file.path;
		const leaf = this.app.workspace.getLeavesOfType("markdown").find(({ view }) =>
			view instanceof MarkdownView && view.file === file && view.editor === editor
		);
		if (!leaf) return;
		const sourceIsCurrent = () =>
			leaf.view instanceof MarkdownView && leaf.view.getMode() === "source" && leaf.view.file === file &&
			leaf.view.editor === editor && file.path === sourcePath && editor.getValue() === source;

		let diskAtStart: string;
		try {
			diskAtStart = await this.app.vault.read(file);
		} catch {
			new Notice("The source note could not be read.");
			return;
		}
		if (!sourceIsCurrent()) {
			new Notice("The source note changed. Start the split again.");
			return;
		}
		const moveLabel = selected ? "Move selected text" : "Move from cursor line to end";
		new SplitTitleModal(this.app, moveLabel, source.slice(from, to).trim(), async (title) => {
			const templateFile = this.app.vault.getAbstractFileByPath(SPLIT_TEMPLATE);
			if (!(templateFile instanceof TFile)) return `Missing ${SPLIT_TEMPLATE}.`;
			const template = await this.app.vault.read(templateFile);
			const frontmatter = (text: string) =>
				parseYaml(getFrontMatterInfo(text).frontmatter) ?? {};
			const properties = childProperties(frontmatter(template), frontmatter(source));
			const result = splitProblemNote({
				source, from, to, title, leaveLink: this.settings.linkAfterSplit,
				template: "---\n" + stringifyYaml(properties).replace(/\s+$/, "") + "\n---\n" + template.slice(bodyStart(template)),
			});
			if (typeof result === "string") return result;

			const folder = file.parent && file.parent.path !== "/" ? `${file.parent.path}/` : "";
			const path = `${folder}${title.trim()}.md`;
			if (await this.app.vault.adapter.exists(path)) {
				return `A note named "${title.trim()}" already exists.`;
			}
			const diskBefore = await this.app.vault.read(file);
			if (!sourceIsCurrent() || (diskBefore !== diskAtStart && diskBefore !== source)) {
				return "The source note changed. Start the split again.";
			}
			const created = await this.app.vault.create(path, result.created);
			const diskAfter = await this.app.vault.read(file).catch(() => null);
			if (!sourceIsCurrent() || (diskAfter !== diskBefore && diskAfter !== source)) {
				new Notice(`Created "${created.basename}". The source changed during Split and was left intact.`);
				return null;
			}
			// Keep the unchanged portions of the editor buffer intact.
			let start = 0;
			while (start < source.length && source[start] === result.source[start]) start++;
			let end = source.length;
			let replacementEnd = result.source.length;
			while (end > start && replacementEnd > start &&
				source[end - 1] === result.source[replacementEnd - 1]) {
				end--;
				replacementEnd--;
			}
			editor.replaceRange(
				result.source.slice(start, replacementEnd),
				editor.offsetToPos(start), editor.offsetToPos(end),
			);
			await leaf.openFile(created, { state: { mode: "source" } });
			const view = leaf.view;
			if (view instanceof MarkdownView && view.file === created) {
				view.editor.setCursor(view.editor.offsetToPos(result.cursorOffset));
				view.editor.focus();
			}
			return null;
		}).open();
	}

	/**
	 * Reading-mode post-processor. It runs synchronously while Obsidian is still
	 * building a block, BEFORE that block is attached to the document — so
	 * `el.closest(...)` and `ctx.getSectionInfo()` are both unreliable here.
	 * That timing is exactly why earlier versions broke on fresh load / nav /
	 * restart: the work ran before the DOM context existed.
	 *
	 * So we do NOTHING here except register a MarkdownRenderChild on the block.
	 * Its onload() fires AFTER the block is in the DOM, where we can reliably
	 * find the reading-view container and partition the note. The render child
	 * re-runs on every render, so the reveal is re-established each time without
	 * relying on source-section information from a detached block. Once attached,
	 * source-section correspondence is required before any content is hidden.
	 */
	renderProblemNote(el: HTMLElement, ctx: MarkdownPostProcessorContext) {
		if (!this.settings.enableReveal) return;

		// Only a block that rendered an <hr> can be the separator. Every other
		// block is handled in CSS, so skip the render-child overhead.
		if (el.tagName !== "HR" && !el.querySelector("hr")) return;

		ctx.addChild(new RevealRenderChild(el, this, ctx));
	}

	/**
	 * Force every open markdown view's reading-mode preview to re-render, so the
	 * post-processor (and thus RevealRenderChild) runs on notes that were already
	 * painted before the plugin finished loading. `rerender(true)` is a full
	 * reprocess; for a view currently in editing/Live Preview it harmlessly
	 * applies the next time reading mode is shown.
	 */
	private rerenderOpenMarkdownViews() {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view;
			if (view instanceof MarkdownView) {
				view.previewMode?.rerender(true);
			}
		}
	}

	/**
	 * Partition the rendered note around the source-established first *** rule.
	 * Runs from a render child's onload, i.e. once `el` is in the document.
	 *
	 * Returns false ONLY if `el` is not yet attached (no container found and
	 * not connected) so the caller can retry on the next frame. Otherwise it
	 * has either installed the reveal bar or decided there is nothing to do.
	 */
	partitionRenderedNote(
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext
	): boolean {
		if (!el.isConnected) return false;
		const hr = findAuthoredSeparator(el, ctx.getSectionInfo(el));
		if (!hr) return true; // block re-rendered without an hr — nothing to do

		// An <hr> is not the separator. Obsidian renders `---`, `___` and
		// `* * *` as <hr> too, and the vault uses `---` as an ordinary thematic
		// break in book and plan notes. Partitioning on the first <hr> hid the
		// contents of 39 such notes behind a reveal bar they never asked for.
		// The convention is a qualifying `***` source line, so check the source.

		// The reading-view container whose direct children are the per-block
		// section wrappers (.markdown-preview-sizer in a pane, .markdown-rendered
		// in embeds/exports). `closest` is reliable now that el is attached.
		const container = el.closest(
			".markdown-preview-sizer, .markdown-rendered"
		) as HTMLElement | null;

		if (container && container !== el) {
			// Only the FIRST *** is the separator (one *** per note, by
			// convention). If a bar already exists, leave later *** as plain
			// rules and don't double-process.
			if (container.querySelector(".pn-reveal-bar")) return true;
			this.installRevealBar(hr, container);
			return true;
		}

		// No recognizable section container. If el is attached, the whole note
		// arrived as one element (embed / exported HTML): partition locally.
		if (el.isConnected) {
			if (el === hr) return true;
			this.partitionWithinEl(el, hr);
			return true;
		}

		return false; // not attached yet — ask caller to retry
	}

	/**
	 * Replace the separator's <hr> with the reveal bar and arrange for every
	 * answer block to be hidden until revealed. The reveal STATE lives on a
	 * single section-level "anchor" element that sits immediately before the
	 * answer blocks; a CSS sibling rule (`.pn-reveal-block ~ *`) then hides the
	 * answers purely by DOM position. That is what survives Obsidian's lazy
	 * re-rendering: blocks rendered later on scroll are hidden the moment they
	 * appear, with no per-block JS and no shared-ancestor coordination.
	 */
	private installRevealBar(hr: HTMLElement, container: HTMLElement) {
		// The section = the container's direct child that holds the hr. This is
		// the sibling of the answer blocks, so it must carry the reveal state.
		let section: HTMLElement = hr;
		while (section.parentElement && section.parentElement !== container) {
			section = section.parentElement;
		}

		const bar = this.buildRevealBar();

		if (section === hr) {
			// The hr is itself a direct child of the container: the bar takes
			// its place at section level and IS the (plugin-owned) anchor.
			hr.replaceWith(bar);
			bar.addClass("pn-reveal-block");
			this.wireRevealBar(bar, bar);
			return;
		}

		// The hr is wrapped in a section. Tag that section as the anchor and
		// replace the hr inside it with the bar. Any trailing content that
		// shared the separator's section is folded into a hidden group governed
		// by the same state.
		const answer = createDiv({ cls: "pn-answer" });
		let node = hr.nextSibling;
		while (node) {
			const next = node.nextSibling;
			answer.appendChild(node);
			node = next;
		}
		hr.replaceWith(bar);
		if (answer.childNodes.length) bar.after(answer);
		section.addClass("pn-reveal-block");
		this.wireRevealBar(bar, section);
	}

	/**
	 * Fallback for whole-note-in-one-element renders (embeds / exported HTML).
	 * Everything after the selected authored rule is moved into a plugin-owned wrapper that
	 * the bar toggles directly — fully self-contained, no ancestor needed.
	 */
	private partitionWithinEl(el: HTMLElement, hr: HTMLHRElement) {
		if (!hr || el.querySelector(".pn-reveal-bar")) return;

		// The top-level child of el that holds the hr.
		let top: HTMLElement = hr;
		while (top.parentElement && top.parentElement !== el) {
			top = top.parentElement;
		}

		const wrapper = createDiv({ cls: "pn-answer-wrapper" });
		// 1) Content after the hr within its own block, in order.
		let inline = hr.nextSibling;
		while (inline) {
			const next = inline.nextSibling;
			wrapper.appendChild(inline);
			inline = next;
		}
		// 2) Every block after the hr's block, in order.
		let block = top.nextSibling;
		while (block) {
			const next = block.nextSibling;
			wrapper.appendChild(block);
			block = next;
		}

		const bar = this.buildRevealBar();
		hr.replaceWith(bar);
		el.appendChild(wrapper);
		this.wireRevealBar(bar, wrapper);
	}

	/** Build the bar element (presentation only; behaviour added by wireRevealBar). */
	private buildRevealBar(): HTMLElement {
		const bar = createDiv({ cls: "pn-reveal-bar" });
		bar.setAttribute("role", "button");
		bar.setAttribute("tabindex", "0");
		return bar;
	}

	/**
	 * Wire the bar to toggle `pn-revealed` on `anchor` (the element that carries
	 * the reveal state — a section wrapper, the bar itself, or the fallback
	 * answer wrapper). The bar re-reads the anchor's state after each toggle so
	 * its label stays correct even on a freshly built bar after re-render.
	 */
	private wireRevealBar(bar: HTMLElement, anchor: HTMLElement) {
		const sync = () => {
			const revealed = anchor.classList.contains("pn-revealed");
			bar.toggleClass("pn-revealed", revealed);
			bar.setAttribute("aria-expanded", revealed ? "true" : "false");
			bar.setText(revealed ? "Hide conjecture" : "Reveal conjecture");
		};

		const onToggle = (e: Event) => {
			e.preventDefault();
			anchor.toggleClass("pn-revealed", !anchor.classList.contains("pn-revealed"));
			sync();
		};
		bar.addEventListener("click", onToggle);
		bar.addEventListener("keydown", (e: KeyboardEvent) => {
			if (e.key === "Enter" || e.key === " ") onToggle(e);
		});

		sync();
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

/**
 * Render child attached to the separator's block. Obsidian calls onload() once
 * the block is in the DOM, which is the earliest point the reading-view
 * container can be located reliably (the post-processor callback runs too
 * early). The work re-runs on every render, so the reveal is re-established
 * after navigation and restart; attached source-section information still
 * establishes which rendered rule is the authored separator.
 */
class RevealRenderChild extends MarkdownRenderChild {
	private done = false;

	constructor(
		containerEl: HTMLElement,
		private plugin: ProblemNotesPlugin,
		private ctx: MarkdownPostProcessorContext
	) {
		super(containerEl);
	}

	onload() {
		// Normally the element is already attached here. If not (some render
		// paths attach a frame later), retry once on the next frame rather than
		// falling back to the unreliable detached-DOM path.
		if (this.plugin.partitionRenderedNote(this.containerEl, this.ctx)) {
			this.done = true;
			return;
		}
		const raf = requestAnimationFrame(() => {
			if (!this.done) {
				this.done = this.plugin.partitionRenderedNote(
					this.containerEl,
					this.ctx
				);
			}
		});
		this.register(() => cancelAnimationFrame(raf));
	}
}

/** Asks for the new note's name, showing the start of what will move. */
class SplitTitleModal extends Modal {
	private title = "";
	private submitting = false;
	private errorEl!: HTMLElement;

	constructor(
		app: App,
		private moveLabel: string,
		private moving: string,
		/** Returns a message when the split was refused, or null once done. */
		private onSubmit: (title: string) => Promise<string | null>
	) {
		super(app);
	}

	onOpen() {
		this.setTitle("Split into a new Problem Note");
		this.contentEl.createEl("p", { text: this.moveLabel });
		const preview = this.moving.replace(/\s+/g, " ");
		this.contentEl.createEl("p", {
			cls: "pn-split-preview",
			text: preview.length > 160 ? `${preview.slice(0, 160)}…` : preview,
		});
		new Setting(this.contentEl).setName("Name").addText((text) => {
			text.setPlaceholder("New note's name").onChange((value) => {
				this.title = value;
				this.errorEl.setText("");
			});
			text.inputEl.addEventListener("keydown", (event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					this.submit();
				}
			});
			window.setTimeout(() => text.inputEl.focus(), 0);
		});
		this.errorEl = this.contentEl.createEl("p", { cls: "pn-split-error" });
		new Setting(this.contentEl).addButton((button) =>
			button.setButtonText("Split").setCta().onClick(() => this.submit())
		);
	}

	private async submit() {
		if (this.submitting) return;
		this.submitting = true;
		try {
			const refusal = titleProblem(this.title) ?? (await this.onSubmit(this.title));
			if (refusal) this.errorEl.setText(refusal);
			else this.close();
		} catch (error) {
			this.errorEl.setText(String(error));
		} finally {
			this.submitting = false;
		}
	}

	onClose() {
		this.contentEl.empty();
	}
}

class ProblemNotesSettingTab extends PluginSettingTab {
	plugin: ProblemNotesPlugin;

	constructor(app: App, plugin: ProblemNotesPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Enable tap-to-reveal for *** notes")
			.setDesc(
				"When on, reading mode hides the answer (below the first ***) " +
					"behind a tap-to-reveal bar. Turn off for plain rendering. " +
					"Reopen a note for changes to take effect."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableReveal)
					.onChange(async (value) => {
						this.plugin.settings.enableReveal = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Leave a link after splitting")
			.setDesc(
				"When a note is split, put a link to the new note where the " +
					"moved text was."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.linkAfterSplit)
					.onChange(async (value) => {
						this.plugin.settings.linkAfterSplit = value;
						await this.plugin.saveSettings();
					})
			);
	}
}
