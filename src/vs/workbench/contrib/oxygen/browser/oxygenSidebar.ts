/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as nls from '../../../../nls.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { registerIcon } from '../../../../platform/theme/common/iconRegistry.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { Extensions as ViewExtensions, IViewContainersRegistry, IViewDescriptorService, IViewsRegistry, ViewContainerLocation } from '../../../common/views.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { ViewPane, IViewPaneOptions } from '../../../browser/parts/views/viewPane.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IOxygenService, OxygenChatMessage, OxygenStreamChunk } from '../common/oxygenService.js';
import { CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { OXYGEN_VIEW_CONTAINER_ID, OXYGEN_SIDEBAR_VIEW_ID } from '../common/oxygenConstants.js';

const oxygenViewIcon = registerIcon('oxygen-view-icon', Codicon.sparkle, nls.localize('oxygenViewIcon', 'Icon for Oxygen Coding Agent sidebar'));

// --- Chat Message Type ---

interface ChatMessage {
	id: string;
	role: 'user' | 'assistant';
	content: string;
	isStreaming: boolean;
	progressSteps: ProgressStep[];
	hasReceivedChunk: boolean;
}

type ProgressStepState = 'pending' | 'active' | 'done' | 'error';

interface ProgressStep {
	key: string;
	label: string;
	state: ProgressStepState;
}

interface ModelOption {
	value: string;
	label: string;
}

const MODEL_OPTIONS: Record<string, readonly ModelOption[]> = {
	anthropic: [
		{ value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
		{ value: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
		{ value: 'claude-3-5-sonnet-latest', label: 'Claude 3.5 Sonnet' },
	],
	google: [
		{ value: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro' },
		{ value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
		{ value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
	],
	openai: [
		{ value: 'gpt-4o', label: 'GPT-4o' },
		{ value: 'gpt-4.1', label: 'GPT-4.1' },
		{ value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
	],
};

function getDefaultModel(provider: string): string {
	return MODEL_OPTIONS[provider]?.[0]?.value || 'gemini-2.5-pro';
}

interface ModelChoice extends ModelOption {
	provider: string;
}

function getModelChoiceValue(provider: string, model: string): string {
	return `${provider}::${model}`;
}

function parseModelChoiceValue(value: string): { provider: string; model: string } {
	const separatorIndex = value.indexOf('::');
	if (separatorIndex === -1) {
		return { provider: 'google', model: value };
	}

	return {
		provider: value.slice(0, separatorIndex),
		model: value.slice(separatorIndex + 2),
	};
}

function getModelChoices(): readonly ModelChoice[] {
	const choices: ModelChoice[] = [];
	for (const [provider, options] of Object.entries(MODEL_OPTIONS)) {
		for (const option of options) {
			choices.push({ provider, ...option });
		}
	}

	return choices;
}

// --- Chat View Pane (must be declared before registration) ---

class OxygenChatViewPane extends ViewPane {

	private chatContainer!: HTMLElement;
	private messagesContainer!: HTMLElement;
	private inputArea!: HTMLTextAreaElement;
	private sendButton!: HTMLButtonElement;
	private modelSelect!: HTMLSelectElement;
	private modelSelect!: HTMLSelectElement;
	private messages: ChatMessage[] = [];
	private history: OxygenChatMessage[] = [];
	private currentCts: CancellationTokenSource | undefined;
	private readonly messageContentElements = new Map<string, HTMLElement>();
	private readonly oxygenConfigurationService: IConfigurationService;
	private selectedProvider: string;
	private selectedModel: string;
	private readonly messageContentElements = new Map<string, HTMLElement>();
	private readonly oxygenConfigurationService: IConfigurationService;
	private selectedProvider: string;
	private selectedModel: string;

	constructor(
		options: IViewPaneOptions,
		@IKeybindingService keybindingService: IKeybindingService,
		@IContextMenuService contextMenuService: IContextMenuService,
		@IConfigurationService configurationService: IConfigurationService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IViewDescriptorService viewDescriptorService: IViewDescriptorService,
		@IInstantiationService instantiationService: IInstantiationService,
		@IOpenerService openerService: IOpenerService,
		@IThemeService themeService: IThemeService,
		@IHoverService hoverService: IHoverService,
		@IOxygenService private readonly oxygenService: IOxygenService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, hoverService);
		this.oxygenConfigurationService = configurationService;
		this.selectedProvider = this.oxygenConfigurationService.getValue<string>('oxygen.provider') || 'google';
		this.selectedModel = this.oxygenConfigurationService.getValue<string>('oxygen.model') || getDefaultModel(this.selectedProvider);
	}

	protected override renderBody(parent: HTMLElement): void {
		super.renderBody(parent);

		this.chatContainer = parent;
		this.chatContainer.classList.add('oxygen-chat-container');

		// CSS
		const style = document.createElement('style');
		style.textContent = `
			.oxygen-chat-container {
				--oxygen-surface: color-mix(in srgb, var(--vscode-sideBar-background) 92%, black 8%);
				--oxygen-elevated-surface: color-mix(in srgb, var(--vscode-sideBar-background) 82%, white 18%);
				--oxygen-card-surface: color-mix(in srgb, var(--vscode-sideBar-background) 78%, white 22%);
				--oxygen-muted: color-mix(in srgb, var(--vscode-foreground) 58%, transparent);
				--oxygen-border: color-mix(in srgb, var(--vscode-foreground) 10%, transparent);
				--oxygen-strong-border: color-mix(in srgb, var(--vscode-foreground) 14%, transparent);
				--oxygen-user-surface: color-mix(in srgb, var(--vscode-button-background) 18%, var(--vscode-sideBar-background) 82%);
				--oxygen-surface: color-mix(in srgb, var(--vscode-sideBar-background) 92%, black 8%);
				--oxygen-elevated-surface: color-mix(in srgb, var(--vscode-sideBar-background) 82%, white 18%);
				--oxygen-card-surface: color-mix(in srgb, var(--vscode-sideBar-background) 78%, white 22%);
				--oxygen-muted: color-mix(in srgb, var(--vscode-foreground) 58%, transparent);
				--oxygen-border: color-mix(in srgb, var(--vscode-foreground) 10%, transparent);
				--oxygen-strong-border: color-mix(in srgb, var(--vscode-foreground) 14%, transparent);
				--oxygen-user-surface: color-mix(in srgb, var(--vscode-button-background) 18%, var(--vscode-sideBar-background) 82%);
				display: flex;
				flex-direction: column;
				height: 100%;
				overflow: hidden;
				font-family: var(--vscode-font-family);
				font-size: 13px;
				background: linear-gradient(180deg, color-mix(in srgb, var(--vscode-sideBar-background) 96%, white 4%) 0%, var(--vscode-sideBar-background) 100%);
			}
			.oxygen-messages {
				flex: 1;
				overflow-y: auto;
				padding: 18px 14px 20px;
				scrollbar-gutter: stable;
			}
			.oxygen-message {
				display: flex;
				flex-direction: column;
				gap: 6px;
				margin-bottom: 18px;
				line-height: 1.55;
			}
			.oxygen-message-role {
				font-size: 11px;
				font-weight: 600;
				letter-spacing: 0.01em;
				color: var(--oxygen-muted);
			}
			.oxygen-message-user .oxygen-message-role {
				align-self: flex-end;
			}
			.oxygen-message-assistant .oxygen-message-role {
				display: none;
			}
			.oxygen-message-content {
				color: var(--vscode-foreground);
				word-break: break-word;
			}
			.oxygen-message-user {
				align-items: flex-end;
			}
			.oxygen-message-user .oxygen-message-content {
				max-width: 94%;
				padding: 10px 14px;
				border-radius: 18px;
				background: var(--oxygen-user-surface);
				border: 1px solid var(--oxygen-strong-border);
				white-space: pre-wrap;
				box-shadow: 0 10px 24px color-mix(in srgb, black 18%, transparent);
			}
			.oxygen-rich-content {
				display: flex;
				flex-direction: column;
				gap: 10px;
			}
			.oxygen-live-progress {
				padding: 10px 12px;
				border-radius: 12px;
				background: color-mix(in srgb, var(--vscode-sideBar-background) 90%, white 10%);
				border: 1px solid var(--oxygen-border);
			}
			.oxygen-live-progress-header {
				font-size: 12px;
				font-weight: 600;
				color: var(--oxygen-muted);
				margin-bottom: 8px;
			}
			.oxygen-live-progress-list {
				display: flex;
				flex-direction: column;
				gap: 6px;
			}
			.oxygen-live-progress-step {
				display: inline-flex;
				align-items: center;
				gap: 8px;
				font-size: 12px;
				line-height: 1.4;
			}
			.oxygen-live-progress-dot {
				width: 8px;
				height: 8px;
				border-radius: 999px;
				flex: 0 0 auto;
			}
			.oxygen-live-progress-step-pending {
				color: color-mix(in srgb, var(--vscode-foreground) 56%, transparent);
			}
			.oxygen-live-progress-step-pending .oxygen-live-progress-dot {
				background: color-mix(in srgb, var(--vscode-foreground) 28%, transparent);
			}
			@keyframes oxygen-spin {
				0% { transform: rotate(0deg); }
				100% { transform: rotate(360deg); }
			}
			@keyframes oxygen-pulse {
				0%, 100% { opacity: 1; }
				50% { opacity: 0.5; }
			}
			.oxygen-live-progress-step-active {
				color: var(--vscode-foreground);
				font-weight: 600;
			}
			.oxygen-live-progress-step-active .oxygen-live-progress-dot {
				width: 10px;
				height: 10px;
				background: transparent;
				border: 2px solid color-mix(in srgb, var(--vscode-focusBorder) 74%, white 26%);
				border-top-color: transparent;
				animation: oxygen-spin 0.8s linear infinite;
				box-shadow: 0 0 0 3px color-mix(in srgb, var(--vscode-focusBorder) 12%, transparent);
			}
			.oxygen-live-progress-header-working {
				color: color-mix(in srgb, var(--vscode-focusBorder) 90%, white 10%);
				animation: oxygen-pulse 1.5s ease-in-out infinite;
			}
			.oxygen-live-progress-step-done {
				color: color-mix(in srgb, var(--vscode-foreground) 78%, transparent);
			}
			.oxygen-live-progress-step-done .oxygen-live-progress-dot {
				background: color-mix(in srgb, var(--vscode-terminal-ansiGreen, #4caf50) 72%, white 28%);
			}
			.oxygen-live-progress-step-error {
				color: color-mix(in srgb, var(--vscode-inputValidation-errorForeground, #ffd7d2) 90%, white 10%);
			}
			.oxygen-live-progress-step-error .oxygen-live-progress-dot {
				background: color-mix(in srgb, var(--vscode-inputValidation-errorBorder, #f48771) 90%, white 10%);
			}
			.oxygen-message-actions {
				display: flex;
				align-items: center;
				gap: 8px;
				padding-top: 4px;
				opacity: 0.88;
			}
			.oxygen-message-user .oxygen-message-actions {
				display: none;
			}
			.oxygen-message-action {
				display: inline-flex;
				align-items: center;
				justify-content: center;
				width: 18px;
				height: 18px;
				padding: 0;
				border: none;
				background: transparent;
				color: var(--oxygen-muted);
				cursor: pointer;
			}
			.oxygen-message-action:hover {
				color: color-mix(in srgb, var(--vscode-foreground) 90%, white 10%);
			}
			.oxygen-message-action .codicon {
				font-size: 14px;
			}
			.oxygen-paragraph,
			.oxygen-rich-heading,
			.oxygen-rich-list,
			.oxygen-thought-chip,
			.oxygen-code-card {
				margin: 0;
			}
			.oxygen-rich-heading {
				font-weight: 700;
				letter-spacing: -0.01em;
				color: color-mix(in srgb, var(--vscode-foreground) 96%, white 4%);
			}
			.oxygen-rich-heading-1 {
				font-size: 22px;
				line-height: 1.25;
			}
			.oxygen-rich-heading-2 {
				font-size: 17px;
				line-height: 1.35;
			}
			.oxygen-rich-heading-3 {
				font-size: 14px;
				line-height: 1.4;
			}
			.oxygen-paragraph {
				color: color-mix(in srgb, var(--vscode-foreground) 88%, transparent);
			}
			.oxygen-alert {
				padding: 12px 14px;
				border-radius: 12px;
				background: color-mix(in srgb, var(--vscode-inputValidation-errorBackground, #5a1d1d) 72%, transparent);
				border: 1px solid color-mix(in srgb, var(--vscode-inputValidation-errorBorder, #f48771) 55%, transparent);
				color: color-mix(in srgb, var(--vscode-inputValidation-errorForeground, #ffd7d2) 92%, white 8%);
			}
			.oxygen-rich-list {
				padding-left: 18px;
				color: color-mix(in srgb, var(--vscode-foreground) 88%, transparent);
			}
			.oxygen-rich-list li + li {
				margin-top: 6px;
			}
			.oxygen-rich-list-item-title {
				font-weight: 700;
				color: color-mix(in srgb, var(--vscode-foreground) 96%, white 4%);
			}
			.oxygen-inline-code {
				display: inline-flex;
				align-items: center;
				padding: 1px 6px;
				border-radius: 7px;
				font-family: var(--monaco-monospace-font, var(--vscode-editor-font-family), monospace);
				font-size: 0.92em;
				background: color-mix(in srgb, var(--vscode-sideBar-background) 64%, white 36%);
				border: 1px solid var(--oxygen-border);
			}
			.oxygen-thought-chip {
				align-self: flex-start;
				display: inline-flex;
				align-items: center;
				gap: 6px;
				padding: 3px 10px;
				border-radius: 999px;
				background: color-mix(in srgb, var(--vscode-sideBar-background) 72%, white 28%);
				border: 1px solid var(--oxygen-border);
				color: var(--oxygen-muted);
				font-size: 12px;
			}
			.oxygen-code-card {
				overflow: hidden;
				border-radius: 14px;
				background: linear-gradient(180deg, color-mix(in srgb, var(--vscode-sideBar-background) 76%, white 24%) 0%, color-mix(in srgb, var(--vscode-sideBar-background) 82%, white 18%) 100%);
				border: 1px solid var(--oxygen-border);
				box-shadow: 0 16px 32px color-mix(in srgb, black 18%, transparent);
			}
			.oxygen-code-card-header {
				display: flex;
				align-items: center;
				justify-content: space-between;
				padding: 10px 12px;
				font-size: 11px;
				font-weight: 600;
				letter-spacing: 0.02em;
				text-transform: uppercase;
				color: var(--oxygen-muted);
				border-bottom: 1px solid var(--oxygen-border);
			}
			.oxygen-code-block {
				margin: 0;
				padding: 14px 14px 16px;
				white-space: pre-wrap;
				font-family: var(--monaco-monospace-font, var(--vscode-editor-font-family), monospace);
				font-size: 12px;
				line-height: 1.5;
				color: color-mix(in srgb, var(--vscode-foreground) 85%, white 15%);
			}
			.oxygen-composer-shell {
				padding: 0 12px 12px;
				background: linear-gradient(180deg, color-mix(in srgb, var(--vscode-sideBar-background) 40%, transparent) 0%, color-mix(in srgb, var(--vscode-sideBar-background) 94%, black 6%) 100%);
			}
			.oxygen-input-area {
				display: flex;
				flex-direction: column;
				gap: 10px;
				padding: 12px 14px;
				border-radius: 18px;
				background: linear-gradient(180deg, color-mix(in srgb, var(--vscode-sideBar-background) 90%, white 10%) 0%, color-mix(in srgb, var(--vscode-sideBar-background) 96%, black 4%) 100%);
				border: 1px solid color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
				box-shadow: 0 8px 18px color-mix(in srgb, black 14%, transparent);
			}
			.oxygen-input {
				width: 100%;
				resize: none;
				border: none;
				background: transparent;
				color: color-mix(in srgb, var(--vscode-input-foreground) 92%, white 8%);
				padding: 0;
				font-family: var(--vscode-font-family);
				font-size: 14px;
				line-height: 1.45;
				min-height: 24px;
				max-height: 160px;
				outline: none;
			}
			.oxygen-input::placeholder {
				color: color-mix(in srgb, var(--vscode-input-placeholderForeground, var(--vscode-descriptionForeground)) 68%, transparent);
			}
			.oxygen-input::placeholder {
				color: color-mix(in srgb, var(--vscode-input-placeholderForeground, var(--vscode-descriptionForeground)) 68%, transparent);
			}
			.oxygen-input:focus {
				outline: none;
			}
			.oxygen-input-footer {
				display: flex;
				align-items: center;
				justify-content: space-between;
				gap: 10px;
				width: 100%;
			}
			.oxygen-input-meta {
				display: flex;
				align-items: center;
				gap: 8px;
				min-width: 0;
			}
			.oxygen-chip,
			.oxygen-icon-btn,
			.oxygen-send-btn,
			.oxygen-select-pill {
				display: inline-flex;
				align-items: center;
				justify-content: center;
				height: 30px;
				border-radius: 999px;
				border: 1px solid var(--oxygen-border);
				background: color-mix(in srgb, var(--vscode-sideBar-background) 90%, white 10%);
				color: color-mix(in srgb, var(--vscode-foreground) 72%, transparent);
				box-sizing: border-box;
			}
			.oxygen-chip,
			.oxygen-select-pill {
				padding: 0 11px;
				font-size: 12px;
				font-weight: 600;
			}
			.oxygen-icon-btn,
			.oxygen-send-btn {
				width: 30px;
				padding: 0;
			}
			.oxygen-icon-btn,
			.oxygen-chip,
			.oxygen-send-btn {
				cursor: pointer;
			}
			.oxygen-chip {
				white-space: nowrap;
			}
			.oxygen-chip-static {
				cursor: default;
			}
			.oxygen-select-pill {
				position: relative;
				padding-right: 28px;
			}
			.oxygen-select-pill select {
				appearance: none;
				-webkit-appearance: none;
				border: none;
				background: transparent;
				color: inherit;
				font: inherit;
				padding: 0;
				outline: none;
				min-width: 0;
				max-width: 160px;
			}
			.oxygen-chip-icon {
				position: absolute;
				right: 10px;
				pointer-events: none;
				font-size: 12px;
				opacity: 0.56;
			}
			.oxygen-icon-btn:hover,
			.oxygen-send-btn:hover,
			.oxygen-select-pill:hover,
			.oxygen-chip:hover {
				background: color-mix(in srgb, var(--vscode-sideBar-background) 84%, white 16%);
			}
			.oxygen-send-btn {
				background: color-mix(in srgb, var(--vscode-button-background) 28%, var(--vscode-sideBar-background) 72%);
				color: color-mix(in srgb, var(--vscode-button-foreground) 76%, transparent);
				border-color: color-mix(in srgb, var(--vscode-button-background) 34%, transparent);
			}
			.oxygen-chip-static {
				cursor: default;
			}
			.oxygen-select-pill {
				position: relative;
				padding-right: 28px;
			}
			.oxygen-select-pill select {
				appearance: none;
				-webkit-appearance: none;
				border: none;
				background: transparent;
				color: inherit;
				font: inherit;
				padding: 0;
				outline: none;
				min-width: 0;
				max-width: 160px;
			}
			.oxygen-chip-icon {
				position: absolute;
				right: 10px;
				pointer-events: none;
				font-size: 12px;
				opacity: 0.56;
			}
			.oxygen-icon-btn:hover,
			.oxygen-send-btn:hover,
			.oxygen-select-pill:hover,
			.oxygen-chip:hover {
				background: color-mix(in srgb, var(--vscode-sideBar-background) 84%, white 16%);
			}
			.oxygen-send-btn {
				background: color-mix(in srgb, var(--vscode-button-background) 28%, var(--vscode-sideBar-background) 72%);
				color: color-mix(in srgb, var(--vscode-button-foreground) 76%, transparent);
				border-color: color-mix(in srgb, var(--vscode-button-background) 34%, transparent);
			}
			.oxygen-send-btn:hover {
				background: color-mix(in srgb, var(--vscode-button-hoverBackground) 38%, var(--vscode-sideBar-background) 62%);
			}
			.oxygen-icon-btn:focus-visible,
			.oxygen-send-btn:focus-visible,
			.oxygen-select-pill:focus-within,
			.oxygen-input-area:focus-within {
				outline: 1px solid var(--vscode-focusBorder);
				outline-offset: 0;
			}
			.oxygen-send-btn:disabled,
			.oxygen-select-pill select:disabled {
				opacity: 0.55;
				cursor: not-allowed;
			}
			.oxygen-send-btn:disabled {
				background: color-mix(in srgb, var(--vscode-button-background) 16%, transparent);
			}
			.oxygen-welcome {
				display: flex;
				flex-direction: column;
				align-items: flex-start;
				justify-content: center;
				height: 100%;
				padding: 8px 4px 20px;
				color: color-mix(in srgb, var(--vscode-foreground) 76%, transparent);
			}
			.oxygen-welcome h2 {
				margin: 0 0 8px;
				font-size: 22px;
				font-weight: 700;
				letter-spacing: -0.02em;
			}
			.oxygen-welcome p {
				margin: 0;
				max-width: 28ch;
				line-height: 1.6;
			}
			.oxygen-cursor-blink {
				display: inline-flex;
				font-size: 15px;
				line-height: 1;
				display: inline-flex;
				font-size: 15px;
				line-height: 1;
				animation: blink 1s step-end infinite;
			}
			.oxygen-icon {
				font-size: 14px;
			}
			.oxygen-send-icon {
				font-size: 15px;
			}
			.oxygen-messages::-webkit-scrollbar {
				width: 10px;
			}
			.oxygen-messages::-webkit-scrollbar-thumb {
				border-radius: 999px;
				border: 2px solid transparent;
				background-clip: padding-box;
				background-color: color-mix(in srgb, var(--vscode-foreground) 18%, transparent);
			}
			.oxygen-icon {
				font-size: 14px;
			}
			.oxygen-send-icon {
				font-size: 15px;
			}
			.oxygen-messages::-webkit-scrollbar {
				width: 10px;
			}
			.oxygen-messages::-webkit-scrollbar-thumb {
				border-radius: 999px;
				border: 2px solid transparent;
				background-clip: padding-box;
				background-color: color-mix(in srgb, var(--vscode-foreground) 18%, transparent);
			}
			@keyframes blink {
				50% { opacity: 0; }
			}
		`;
		this.chatContainer.appendChild(style);

		this.messagesContainer = document.createElement('div');
		this.messagesContainer.className = 'oxygen-messages';
		this.chatContainer.appendChild(this.messagesContainer);

		this.renderWelcome();

		const composerShell = document.createElement('div');
		composerShell.className = 'oxygen-composer-shell';

		const inputAreaEl = document.createElement('div');
		inputAreaEl.className = 'oxygen-input-area';

		this.inputArea = document.createElement('textarea');
		this.inputArea.className = 'oxygen-input';
		this.inputArea.placeholder = 'Ask anything (⌥L)';
		this.inputArea.rows = 1;
		this.inputArea.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && !e.shiftKey) {
				e.preventDefault();
				this.handleSend();
			}
		});
		this.inputArea.addEventListener('input', () => {
			this.inputArea.style.height = 'auto';
			this.inputArea.style.height = Math.min(this.inputArea.scrollHeight, 150) + 'px';
		});
		inputAreaEl.appendChild(this.inputArea);

		const inputFooter = document.createElement('div');
		inputFooter.className = 'oxygen-input-footer';

		const inputFooterLeft = document.createElement('div');
		inputFooterLeft.className = 'oxygen-input-meta';

		const attachButton = this.createIconButton(Codicon.add, 'Add context');
		attachButton.addEventListener('click', () => this.inputArea.focus());
		inputFooterLeft.appendChild(attachButton);

		const modeChip = document.createElement('div');
		modeChip.className = 'oxygen-chip oxygen-chip-static';
		modeChip.textContent = 'Code';
		inputFooterLeft.appendChild(modeChip);

		const modelSelectWrap = document.createElement('div');
		modelSelectWrap.className = 'oxygen-select-pill';
		this.modelSelect = document.createElement('select');
		this.modelSelect.title = 'Model';
		this.modelSelect.addEventListener('change', () => {
			const { provider, model } = parseModelChoiceValue(this.modelSelect.value);
			this.selectedProvider = provider;
			this.selectedModel = model;
		});
		this.syncModelSelect();
		const modelChevron = document.createElement('span');
		modelChevron.classList.add('oxygen-chip-icon', ...ThemeIcon.asClassNameArray(Codicon.chevronDown));
		modelSelectWrap.appendChild(this.modelSelect);
		modelSelectWrap.appendChild(modelChevron);
		inputFooterLeft.appendChild(modelSelectWrap);

		const inputFooterRight = document.createElement('div');
		inputFooterRight.className = 'oxygen-input-meta';

		const microphoneButton = this.createIconButton(Codicon.mic, 'Voice input');
		microphoneButton.addEventListener('click', () => this.inputArea.focus());
		inputFooterRight.appendChild(microphoneButton);
		inputAreaEl.appendChild(this.inputArea);

		const inputFooter = document.createElement('div');
		inputFooter.className = 'oxygen-input-footer';

		const inputFooterLeft = document.createElement('div');
		inputFooterLeft.className = 'oxygen-input-meta';

		const attachButton = this.createIconButton(Codicon.add, 'Add context');
		attachButton.addEventListener('click', () => this.inputArea.focus());
		inputFooterLeft.appendChild(attachButton);

		const modeChip = document.createElement('div');
		modeChip.className = 'oxygen-chip oxygen-chip-static';
		modeChip.textContent = 'Code';
		inputFooterLeft.appendChild(modeChip);

		const modelSelectWrap = document.createElement('div');
		modelSelectWrap.className = 'oxygen-select-pill';
		this.modelSelect = document.createElement('select');
		this.modelSelect.title = 'Model';
		this.modelSelect.addEventListener('change', () => {
			const { provider, model } = parseModelChoiceValue(this.modelSelect.value);
			this.selectedProvider = provider;
			this.selectedModel = model;
		});
		this.syncModelSelect();
		const modelChevron = document.createElement('span');
		modelChevron.classList.add('oxygen-chip-icon', ...ThemeIcon.asClassNameArray(Codicon.chevronDown));
		modelSelectWrap.appendChild(this.modelSelect);
		modelSelectWrap.appendChild(modelChevron);
		inputFooterLeft.appendChild(modelSelectWrap);

		const inputFooterRight = document.createElement('div');
		inputFooterRight.className = 'oxygen-input-meta';

		const microphoneButton = this.createIconButton(Codicon.mic, 'Voice input');
		microphoneButton.addEventListener('click', () => this.inputArea.focus());
		inputFooterRight.appendChild(microphoneButton);

		this.sendButton = document.createElement('button');
		this.sendButton.className = 'oxygen-send-btn';
		this.sendButton.type = 'button';
		this.sendButton.setAttribute('aria-label', 'Send');
		const sendIcon = document.createElement('span');
		sendIcon.classList.add('oxygen-send-icon', ...ThemeIcon.asClassNameArray(Codicon.arrowUp));
		this.sendButton.appendChild(sendIcon);
		this.sendButton.addEventListener('click', () => this.handleSend());
		inputFooterRight.appendChild(this.sendButton);

		inputFooter.appendChild(inputFooterLeft);
		inputFooter.appendChild(inputFooterRight);
		inputAreaEl.appendChild(inputFooter);
		composerShell.appendChild(inputAreaEl);
		this.chatContainer.appendChild(composerShell);
	}

	private syncModelSelect(): void {
		const options = getModelChoices();
		if (!options.some(option => option.provider === this.selectedProvider && option.value === this.selectedModel)) {
			const fallbackModel = options[0];
			this.selectedProvider = fallbackModel?.provider || 'google';
			this.selectedModel = fallbackModel?.value || getDefaultModel(this.selectedProvider);
		}

		this.modelSelect.replaceChildren();
		for (const optionData of options) {
			const option = document.createElement('option');
			option.value = getModelChoiceValue(optionData.provider, optionData.value);
			option.textContent = optionData.label;
			this.modelSelect.appendChild(option);
		}
		this.modelSelect.value = getModelChoiceValue(this.selectedProvider, this.selectedModel);
	}

	private createIconButton(icon: ThemeIcon, ariaLabel: string): HTMLButtonElement {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'oxygen-icon-btn';
		button.setAttribute('aria-label', ariaLabel);
		button.title = ariaLabel;

		const iconElement = document.createElement('span');
		iconElement.classList.add('oxygen-icon', ...ThemeIcon.asClassNameArray(icon));
		button.appendChild(iconElement);

		return button;
	}

	private setProgressStep(message: ChatMessage, key: string, label: string, state: ProgressStepState): void {
		const existing = message.progressSteps.find(step => step.key === key);
		if (existing) {
			existing.label = label;
			existing.state = state;
			return;
		}

		message.progressSteps.push({ key, label, state });
	}

	private markProgressStepDone(message: ChatMessage, key: string): void {
		const existing = message.progressSteps.find(step => step.key === key);
		if (existing && existing.state !== 'error') {
			existing.state = 'done';
		}
	}

	private normalizeToolStepLabel(rawToolChunk: string): string {
		const firstLine = rawToolChunk.split('\n').map(line => line.trim()).find(Boolean) || 'tool step';
		if (firstLine.length <= 52) {
			return firstLine;
		}

		return `${firstLine.slice(0, 49)}...`;
	}

	private updateAssistantProgress(message: ChatMessage, chunk: OxygenStreamChunk): void {
		if (message.role !== 'assistant' || chunk.type === 'done') {
			return;
		}

		message.hasReceivedChunk = true;

		switch (chunk.type) {
			case 'thinking':
				this.setProgressStep(message, 'thinking', 'Thinking', 'active');
				break;
			case 'tool_use': {
				this.markProgressStepDone(message, 'thinking');
				const toolLabel = this.normalizeToolStepLabel(chunk.content);
				this.setProgressStep(message, `tool:${toolLabel}`, toolLabel, 'active');
				break;
			}
			case 'text':
				this.markProgressStepDone(message, 'thinking');
				for (const step of message.progressSteps) {
					if (step.state === 'active') { step.state = 'done'; }
				}
				break;
			case 'error':
				this.setProgressStep(message, 'error', `Error: ${chunk.content}`, 'error');
				break;
		}
	}

	private finalizeAssistantProgress(message: ChatMessage): void {
		if (message.role !== 'assistant') {
			return;
		}

		for (const step of message.progressSteps) {
			if (step.state === 'active' || step.state === 'pending') {
				step.state = 'done';
			}
		}
	}

	private renderProgressPanel(steps: readonly ProgressStep[]): HTMLElement {
		const panel = document.createElement('div');
		panel.className = 'oxygen-live-progress';

		const header = document.createElement('div');
		const hasActive = steps.some(step => step.state === 'active');
		const doneCount = steps.filter(step => step.state === 'done').length;
		header.className = hasActive
			? 'oxygen-live-progress-header oxygen-live-progress-header-working'
			: 'oxygen-live-progress-header';
		header.textContent = hasActive
			? `Working... (${doneCount} step${doneCount === 1 ? '' : 's'} done)`
			: `${doneCount} step${doneCount === 1 ? '' : 's'} done`;
		panel.appendChild(header);

		const list = document.createElement('div');
		list.className = 'oxygen-live-progress-list';
		for (const step of steps) {
			const row = document.createElement('div');
			row.className = `oxygen-live-progress-step oxygen-live-progress-step-${step.state}`;

			const dot = document.createElement('span');
			dot.className = 'oxygen-live-progress-dot';
			row.appendChild(dot);

			const label = document.createElement('span');
			label.textContent = step.label;
			row.appendChild(label);

			list.appendChild(row);
		}
		panel.appendChild(list);

		return panel;
	}

	private createMessageActionButton(icon: ThemeIcon, ariaLabel: string, onClick: () => void): HTMLButtonElement {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'oxygen-message-action';
		button.setAttribute('aria-label', ariaLabel);
		button.title = ariaLabel;
		button.addEventListener('click', onClick);

		const iconElement = document.createElement('span');
		iconElement.classList.add(...ThemeIcon.asClassNameArray(icon));
		button.appendChild(iconElement);

		return button;
	}

	private renderWelcome(): void {
		this.messagesContainer.replaceChildren();
		this.messageContentElements.clear();
		const welcome = document.createElement('div');
		welcome.className = 'oxygen-welcome';
		const heading = document.createElement('h2');
		heading.textContent = 'Oxygen Coding Agent';
		const description = document.createElement('p');
		description.textContent = 'Ask anything about your code, inspect results, and iterate in a focused chat workspace.';
		welcome.appendChild(heading);
		welcome.appendChild(description);
		this.messagesContainer.appendChild(welcome);
	}

	private async handleSend(): Promise<void> {
		const text = this.inputArea.value.trim();
		if (!text) { return; }

		if (this.messages.length === 0) {
			this.messagesContainer.replaceChildren();
			this.messageContentElements.clear();
		}

		const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text, isStreaming: false, progressSteps: [], hasReceivedChunk: false };
		this.messages.push(userMsg);
		this.renderMessage(userMsg);

		const assistantMsg: ChatMessage = {
			id: crypto.randomUUID(),
			role: 'assistant',
			content: '',
			isStreaming: true,
			progressSteps: [],
			hasReceivedChunk: false,
		};
		this.messages.push(assistantMsg);
		const assistantEl = this.renderMessage(assistantMsg);

		this.inputArea.value = '';
		this.inputArea.style.height = 'auto';
		this.sendButton.disabled = true;
		this.modelSelect.disabled = true;
		this.modelSelect.disabled = true;

		this.currentCts?.cancel();
		this.currentCts = new CancellationTokenSource();
		const token = this.currentCts.token;

		try {
			for await (const chunk of this.oxygenService.sendMessage(text, this.history, token, { provider: this.selectedProvider, model: this.selectedModel })) {
				if (token.isCancellationRequested) { break; }
				this.updateAssistantProgress(assistantMsg, chunk);
				this.appendAssistantChunk(assistantMsg, chunk);
				this.updateMessageContent(assistantEl, assistantMsg);
			}
		} catch (err) {
			assistantMsg.content += `\n\nError: ${err instanceof Error ? err.message : 'Unknown error'}`;
			this.setProgressStep(
				assistantMsg,
				'error',
				`Error: ${err instanceof Error ? err.message : 'Unknown error'}`,
				'error',
			);
			this.updateMessageContent(assistantEl, assistantMsg);
		}

		this.finalizeAssistantProgress(assistantMsg);
		assistantMsg.isStreaming = false;
		this.updateMessageContent(assistantEl, assistantMsg);
		this.updateMessageContent(assistantEl, assistantMsg);
		this.sendButton.disabled = false;
		this.modelSelect.disabled = false;
		this.modelSelect.disabled = false;

		this.history.push({ role: 'user', content: text });
		this.history.push({ role: 'assistant', content: assistantMsg.content });

		this.scrollToBottom();
	}

	private renderMessage(msg: ChatMessage): HTMLElement {
		const el = document.createElement('div');
		el.className = `oxygen-message oxygen-message-${msg.role}`;
		el.dataset.id = msg.id;

		const roleLabel = document.createElement('div');
		roleLabel.className = 'oxygen-message-role';
		roleLabel.textContent = msg.role === 'user' ? 'You' : 'Oxygen Coding Agent';

		const content = document.createElement('div');
		content.className = 'oxygen-message-content';
		content.dataset.role = msg.role;
		this.messageContentElements.set(msg.id, content);
		this.renderMessageContent(content, msg.role, msg.content, msg.isStreaming, msg.progressSteps);

		const actions = document.createElement('div');
		actions.className = 'oxygen-message-actions';
		if (msg.role === 'assistant') {
			actions.appendChild(this.createMessageActionButton(Codicon.thumbsup, 'Helpful', () => undefined));
			actions.appendChild(this.createMessageActionButton(Codicon.thumbsdown, 'Not helpful', () => undefined));
			actions.appendChild(this.createMessageActionButton(Codicon.copy, 'Copy response', async () => {
				try {
					await navigator.clipboard.writeText(msg.content);
				} catch {
					return;
				}
			}));
			actions.appendChild(this.createMessageActionButton(Codicon.more, 'More actions', () => undefined));
		}

		el.appendChild(roleLabel);
		el.appendChild(content);
		el.appendChild(actions);
		el.appendChild(actions);
		this.messagesContainer.appendChild(el);
		this.scrollToBottom();

		return el;
	}

	private updateMessageContent(el: HTMLElement, message: ChatMessage): void {
		const messageId = el.dataset.id;
		const contentEl = messageId ? this.messageContentElements.get(messageId) : undefined;
		if (contentEl) {
			const role = contentEl.dataset.role === 'user' ? 'user' : 'assistant';
			this.renderMessageContent(contentEl, role, message.content, message.isStreaming, message.progressSteps);
		}
		this.scrollToBottom();
	}

	private appendAssistantChunk(message: ChatMessage, chunk: OxygenStreamChunk): void {
		if (chunk.type === 'done') {
			return;
		}

		const separator = message.content.trim().length > 0 ? '\n\n' : '';
		switch (chunk.type) {
			case 'text':
				message.content += chunk.content;
				break;
			case 'thinking':
				break;
			case 'tool_use':
				break;
			case 'error':
				message.content += `${separator}Error: ${chunk.content}`;
				break;
		}
	}

	private renderMessageContent(target: HTMLElement, role: ChatMessage['role'], content: string, isStreaming: boolean, progressSteps: readonly ProgressStep[]): void {
		target.replaceChildren();

		const richContent = document.createElement('div');
		richContent.className = 'oxygen-rich-content';

		if (role === 'assistant' && progressSteps.length > 0) {
			richContent.appendChild(this.renderProgressPanel(progressSteps));
		}

		if (!content && isStreaming) {
			const cursor = document.createElement('span');
			cursor.className = 'oxygen-cursor-blink';
			cursor.textContent = '\u258C';
			richContent.appendChild(cursor);
			target.appendChild(richContent);
			return;
		}

		if (!content) {
			if (richContent.children.length > 0) {
				target.appendChild(richContent);
			}
			return;
		}

		if (role === 'user') {
			target.textContent = content;
			return;
		}
		const lines = content.replace(/\r/g, '').split('\n');
		let index = 0;

		while (index < lines.length) {
			const line = lines[index];
			const trimmed = line.trim();

			if (!trimmed) {
				index++;
				continue;
			}

			if (trimmed.startsWith('```')) {
				const language = trimmed.slice(3).trim() || 'Output';
				const codeLines: string[] = [];
				index++;
				while (index < lines.length && !lines[index].trim().startsWith('```')) {
					codeLines.push(lines[index]);
					index++;
				}
				if (index < lines.length) {
					index++;
				}

				const codeCard = document.createElement('div');
				codeCard.className = 'oxygen-code-card';
				const codeCardHeader = document.createElement('div');
				codeCardHeader.className = 'oxygen-code-card-header';
				codeCardHeader.textContent = language;
				const codeBlock = document.createElement('pre');
				codeBlock.className = 'oxygen-code-block';
				codeBlock.textContent = codeLines.join('\n');
				codeCard.appendChild(codeCardHeader);
				codeCard.appendChild(codeBlock);
				richContent.appendChild(codeCard);
				continue;
			}

			const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
			if (headingMatch) {
				const heading = document.createElement('div');
				heading.className = `oxygen-rich-heading oxygen-rich-heading-${headingMatch[1].length}`;
				this.appendInlineContent(heading, headingMatch[2]);
				richContent.appendChild(heading);
				index++;
				continue;
			}

			if (/^Thought\b/i.test(trimmed)) {
				const thoughtChip = document.createElement('div');
				thoughtChip.className = 'oxygen-thought-chip';
				thoughtChip.textContent = trimmed;
				richContent.appendChild(thoughtChip);
				index++;
				continue;
			}

			if (/^[-*]\s+/.test(trimmed)) {
				const list = document.createElement('ul');
				list.className = 'oxygen-rich-list';
				while (index < lines.length && /^[-*]\s+/.test(lines[index].trim())) {
					const itemText = lines[index].trim().replace(/^[-*]\s+/, '');
					const item = document.createElement('li');
					const titleMatch = /^\*\*(.+?)\*\*\s*(.*)$/.exec(itemText);
					if (titleMatch) {
						const title = document.createElement('span');
						title.className = 'oxygen-rich-list-item-title';
						title.textContent = titleMatch[1];
						item.appendChild(title);
						if (titleMatch[2]) {
							item.appendChild(document.createTextNode(titleMatch[2].startsWith(':') ? ` ${titleMatch[2]}` : ` ${titleMatch[2]}`));
						}
					} else {
						this.appendInlineContent(item, itemText);
					}
					list.appendChild(item);
					index++;
				}
				richContent.appendChild(list);
				continue;
			}

			const orderedMatch = /^\d+\.\s+/.exec(trimmed);
			if (orderedMatch) {
				const list = document.createElement('ol');
				list.className = 'oxygen-rich-list';
				while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
					const item = document.createElement('li');
					this.appendInlineContent(item, lines[index].trim().replace(/^\d+\.\s+/, ''));
					list.appendChild(item);
					index++;
				}
				richContent.appendChild(list);
				continue;
			}

			const paragraphLines: string[] = [];
			while (
				index < lines.length &&
				lines[index].trim() &&
				!lines[index].trim().startsWith('```') &&
				!/^(#{1,3})\s+/.test(lines[index].trim()) &&
				!/^Thought\b/i.test(lines[index].trim()) &&
				!/^[-*]\s+/.test(lines[index].trim()) &&
				!/^\d+\.\s+/.test(lines[index].trim())
			) {
				paragraphLines.push(lines[index].trim());
				index++;
			}

			const paragraph = document.createElement('p');
			paragraph.className = trimmed.startsWith('Error:') ? 'oxygen-paragraph oxygen-alert' : 'oxygen-paragraph';
			this.appendInlineContent(paragraph, paragraphLines.join(' '));
			richContent.appendChild(paragraph);
		}

		target.appendChild(richContent);
	}

	private appendInlineContent(parent: HTMLElement, text: string): void {
		let cursor = 0;
		while (cursor < text.length) {
			const boldIndex = text.indexOf('**', cursor);
			const codeIndex = text.indexOf('`', cursor);
			const candidates = [boldIndex, codeIndex].filter(index => index >= 0).sort((left, right) => left - right);
			const nextTokenIndex = candidates[0];

			if (nextTokenIndex === undefined) {
				parent.appendChild(document.createTextNode(text.slice(cursor)));
				break;
			}

			if (nextTokenIndex > cursor) {
				parent.appendChild(document.createTextNode(text.slice(cursor, nextTokenIndex)));
				cursor = nextTokenIndex;
				continue;
			}

			if (boldIndex === cursor) {
				const endIndex = text.indexOf('**', cursor + 2);
				if (endIndex !== -1) {
					const strong = document.createElement('strong');
					strong.textContent = text.slice(cursor + 2, endIndex);
					parent.appendChild(strong);
					cursor = endIndex + 2;
					continue;
				}
			}

			if (codeIndex === cursor) {
				const endIndex = text.indexOf('`', cursor + 1);
				if (endIndex !== -1) {
					const code = document.createElement('code');
					code.className = 'oxygen-inline-code';
					code.textContent = text.slice(cursor + 1, endIndex);
					parent.appendChild(code);
					cursor = endIndex + 1;
					continue;
				}
			}

			parent.appendChild(document.createTextNode(text[cursor]));
			cursor++;
		}
	}

	private appendAssistantChunk(message: ChatMessage, chunk: OxygenStreamChunk): void {
		if (chunk.type === 'done') {
			return;
		}

		const separator = message.content.trim().length > 0 ? '\n\n' : '';
		switch (chunk.type) {
			case 'text':
				message.content += chunk.content;
				break;
			case 'thinking':
				break;
			case 'tool_use':
				break;
			case 'error':
				message.content += `${separator}Error: ${chunk.content}`;
				break;
		}
	}

	private renderMessageContent(target: HTMLElement, role: ChatMessage['role'], content: string, isStreaming: boolean, progressSteps: readonly ProgressStep[]): void {
		target.replaceChildren();

		const richContent = document.createElement('div');
		richContent.className = 'oxygen-rich-content';

		if (role === 'assistant' && progressSteps.length > 0) {
			richContent.appendChild(this.renderProgressPanel(progressSteps));
		}

		if (!content && isStreaming) {
			const cursor = document.createElement('span');
			cursor.className = 'oxygen-cursor-blink';
			cursor.textContent = '\u258C';
			richContent.appendChild(cursor);
			target.appendChild(richContent);
			return;
		}

		if (!content) {
			if (richContent.children.length > 0) {
				target.appendChild(richContent);
			}
			return;
		}

		if (role === 'user') {
			target.textContent = content;
			return;
		}
		const lines = content.replace(/\r/g, '').split('\n');
		let index = 0;

		while (index < lines.length) {
			const line = lines[index];
			const trimmed = line.trim();

			if (!trimmed) {
				index++;
				continue;
			}

			if (trimmed.startsWith('```')) {
				const language = trimmed.slice(3).trim() || 'Output';
				const codeLines: string[] = [];
				index++;
				while (index < lines.length && !lines[index].trim().startsWith('```')) {
					codeLines.push(lines[index]);
					index++;
				}
				if (index < lines.length) {
					index++;
				}

				const codeCard = document.createElement('div');
				codeCard.className = 'oxygen-code-card';
				const codeCardHeader = document.createElement('div');
				codeCardHeader.className = 'oxygen-code-card-header';
				codeCardHeader.textContent = language;
				const codeBlock = document.createElement('pre');
				codeBlock.className = 'oxygen-code-block';
				codeBlock.textContent = codeLines.join('\n');
				codeCard.appendChild(codeCardHeader);
				codeCard.appendChild(codeBlock);
				richContent.appendChild(codeCard);
				continue;
			}

			const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
			if (headingMatch) {
				const heading = document.createElement('div');
				heading.className = `oxygen-rich-heading oxygen-rich-heading-${headingMatch[1].length}`;
				this.appendInlineContent(heading, headingMatch[2]);
				richContent.appendChild(heading);
				index++;
				continue;
			}

			if (/^Thought\b/i.test(trimmed)) {
				const thoughtChip = document.createElement('div');
				thoughtChip.className = 'oxygen-thought-chip';
				thoughtChip.textContent = trimmed;
				richContent.appendChild(thoughtChip);
				index++;
				continue;
			}

			if (/^[-*]\s+/.test(trimmed)) {
				const list = document.createElement('ul');
				list.className = 'oxygen-rich-list';
				while (index < lines.length && /^[-*]\s+/.test(lines[index].trim())) {
					const itemText = lines[index].trim().replace(/^[-*]\s+/, '');
					const item = document.createElement('li');
					const titleMatch = /^\*\*(.+?)\*\*\s*(.*)$/.exec(itemText);
					if (titleMatch) {
						const title = document.createElement('span');
						title.className = 'oxygen-rich-list-item-title';
						title.textContent = titleMatch[1];
						item.appendChild(title);
						if (titleMatch[2]) {
							item.appendChild(document.createTextNode(titleMatch[2].startsWith(':') ? ` ${titleMatch[2]}` : ` ${titleMatch[2]}`));
						}
					} else {
						this.appendInlineContent(item, itemText);
					}
					list.appendChild(item);
					index++;
				}
				richContent.appendChild(list);
				continue;
			}

			const orderedMatch = /^\d+\.\s+/.exec(trimmed);
			if (orderedMatch) {
				const list = document.createElement('ol');
				list.className = 'oxygen-rich-list';
				while (index < lines.length && /^\d+\.\s+/.test(lines[index].trim())) {
					const item = document.createElement('li');
					this.appendInlineContent(item, lines[index].trim().replace(/^\d+\.\s+/, ''));
					list.appendChild(item);
					index++;
				}
				richContent.appendChild(list);
				continue;
			}

			const paragraphLines: string[] = [];
			while (
				index < lines.length &&
				lines[index].trim() &&
				!lines[index].trim().startsWith('```') &&
				!/^(#{1,3})\s+/.test(lines[index].trim()) &&
				!/^Thought\b/i.test(lines[index].trim()) &&
				!/^[-*]\s+/.test(lines[index].trim()) &&
				!/^\d+\.\s+/.test(lines[index].trim())
			) {
				paragraphLines.push(lines[index].trim());
				index++;
			}

			const paragraph = document.createElement('p');
			paragraph.className = trimmed.startsWith('Error:') ? 'oxygen-paragraph oxygen-alert' : 'oxygen-paragraph';
			this.appendInlineContent(paragraph, paragraphLines.join(' '));
			richContent.appendChild(paragraph);
		}

		target.appendChild(richContent);
	}

	private appendInlineContent(parent: HTMLElement, text: string): void {
		let cursor = 0;
		while (cursor < text.length) {
			const boldIndex = text.indexOf('**', cursor);
			const codeIndex = text.indexOf('`', cursor);
			const candidates = [boldIndex, codeIndex].filter(index => index >= 0).sort((left, right) => left - right);
			const nextTokenIndex = candidates[0];

			if (nextTokenIndex === undefined) {
				parent.appendChild(document.createTextNode(text.slice(cursor)));
				break;
			}

			if (nextTokenIndex > cursor) {
				parent.appendChild(document.createTextNode(text.slice(cursor, nextTokenIndex)));
				cursor = nextTokenIndex;
				continue;
			}

			if (boldIndex === cursor) {
				const endIndex = text.indexOf('**', cursor + 2);
				if (endIndex !== -1) {
					const strong = document.createElement('strong');
					strong.textContent = text.slice(cursor + 2, endIndex);
					parent.appendChild(strong);
					cursor = endIndex + 2;
					continue;
				}
			}

			if (codeIndex === cursor) {
				const endIndex = text.indexOf('`', cursor + 1);
				if (endIndex !== -1) {
					const code = document.createElement('code');
					code.className = 'oxygen-inline-code';
					code.textContent = text.slice(cursor + 1, endIndex);
					parent.appendChild(code);
					cursor = endIndex + 1;
					continue;
				}
			}

			parent.appendChild(document.createTextNode(text[cursor]));
			cursor++;
		}
	}

	private scrollToBottom(): void {
		this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
	}
}

// --- View Container & View Registration ---

const viewContainer = Registry.as<IViewContainersRegistry>(
	ViewExtensions.ViewContainersRegistry
).registerViewContainer({
	id: OXYGEN_VIEW_CONTAINER_ID,
	title: nls.localize2('oxygen', 'Oxygen Coding Agent'),
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [OXYGEN_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: true }]),
	icon: oxygenViewIcon,
	order: 10,
	hideIfEmpty: false,
}, ViewContainerLocation.AuxiliaryBar, { isDefault: true, doNotRegisterOpenCommand: true });

Registry.as<IViewsRegistry>(ViewExtensions.ViewsRegistry).registerViews([{
	id: OXYGEN_SIDEBAR_VIEW_ID,
	name: nls.localize2('oxygenChat', 'Chat'),
	containerIcon: oxygenViewIcon,
	ctorDescriptor: new SyncDescriptor(OxygenChatViewPane),
	canToggleVisibility: false,
	canMoveView: true,
	order: 0,
}], viewContainer);

class OxygenSidebarStartupContribution {
	static readonly ID = 'oxygen.sidebarStartupContribution';

	constructor(
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IViewsService private readonly viewsService: IViewsService,
	) {
		setTimeout(() => {
			void this.showOxygenSidebar();
		}, 750);
	}

	private async showOxygenSidebar(): Promise<void> {
		try {
			this.layoutService.setPartHidden(false, Parts.AUXILIARYBAR_PART);
			await this.viewsService.openView(OXYGEN_SIDEBAR_VIEW_ID, false);
		} catch {
			return;
		}
	}
}

registerWorkbenchContribution2(OxygenSidebarStartupContribution.ID, OxygenSidebarStartupContribution, WorkbenchPhase.AfterRestored);

// --- View Container & View Registration ---

const viewContainer = Registry.as<IViewContainersRegistry>(
	ViewExtensions.ViewContainersRegistry
).registerViewContainer({
	id: OXYGEN_VIEW_CONTAINER_ID,
	title: nls.localize2('oxygen', 'Oxygen Coding Agent'),
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [OXYGEN_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: true }]),
	icon: oxygenViewIcon,
	order: 10,
	hideIfEmpty: false,
}, ViewContainerLocation.AuxiliaryBar, { isDefault: true, doNotRegisterOpenCommand: true });

Registry.as<IViewsRegistry>(ViewExtensions.ViewsRegistry).registerViews([{
	id: OXYGEN_SIDEBAR_VIEW_ID,
	name: nls.localize2('oxygenChat', 'Chat'),
	containerIcon: oxygenViewIcon,
	ctorDescriptor: new SyncDescriptor(OxygenChatViewPane),
	canToggleVisibility: false,
	canMoveView: true,
	order: 0,
}], viewContainer);

class OxygenSidebarStartupContribution {
	static readonly ID = 'oxygen.sidebarStartupContribution';

	constructor(
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IViewsService private readonly viewsService: IViewsService,
	) {
		setTimeout(() => {
			void this.showOxygenSidebar();
		}, 750);
	}

	private async showOxygenSidebar(): Promise<void> {
		try {
			this.layoutService.setPartHidden(false, Parts.AUXILIARYBAR_PART);
			await this.viewsService.openView(OXYGEN_SIDEBAR_VIEW_ID, false);
		} catch {
			return;
		}
	}
}

registerWorkbenchContribution2(OxygenSidebarStartupContribution.ID, OxygenSidebarStartupContribution, WorkbenchPhase.AfterRestored);
