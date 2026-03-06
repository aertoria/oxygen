/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as nls from '../../../../nls.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { registerIcon } from '../../../../platform/theme/common/iconRegistry.js';
import { SyncDescriptor } from '../../../../platform/instantiation/common/descriptors.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { ViewPaneContainer } from '../../../browser/parts/views/viewPaneContainer.js';
import { Extensions as ViewExtensions, IViewContainersRegistry, IViewsRegistry, ViewContainerLocation } from '../../../common/views.js';
import { ViewPane, IViewPaneOptions } from '../../../browser/parts/views/viewPane.js';
import { IKeybindingService } from '../../../../platform/keybinding/common/keybinding.js';
import { IContextMenuService } from '../../../../platform/contextview/browser/contextView.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IViewDescriptorService } from '../../../common/views.js';
import { IOpenerService } from '../../../../platform/opener/common/opener.js';
import { IThemeService } from '../../../../platform/theme/common/themeService.js';
import { ITelemetryService } from '../../../../platform/telemetry/common/telemetry.js';
import { IContextKeyService } from '../../../../platform/contextkey/common/contextkey.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { IOxygenService, OxygenChatMessage, OxygenStreamChunk } from '../common/oxygenService.js';
import { CancellationTokenSource } from '../../../../base/common/cancellation.js';
import { OXYGEN_VIEW_CONTAINER_ID, OXYGEN_SIDEBAR_VIEW_ID } from '../common/oxygenConstants.js';

const oxygenViewIcon = registerIcon('oxygen-view-icon', Codicon.sparkle, nls.localize('oxygenViewIcon', 'Icon for Oxygen AI sidebar'));

// Register the View Container
const viewContainer = Registry.as<IViewContainersRegistry>(
	ViewExtensions.ViewContainersRegistry
).registerViewContainer({
	id: OXYGEN_VIEW_CONTAINER_ID,
	title: nls.localize2('oxygen', 'Oxygen AI'),
	ctorDescriptor: new SyncDescriptor(ViewPaneContainer, [OXYGEN_VIEW_CONTAINER_ID, { mergeViewWithContainerWhenSingleView: true }]),
	icon: oxygenViewIcon,
	order: 10,
	hideIfEmpty: false,
}, ViewContainerLocation.AuxiliaryBar);

// Register the Chat View
Registry.as<IViewsRegistry>(ViewExtensions.ViewsRegistry).registerViews([{
	id: OXYGEN_SIDEBAR_VIEW_ID,
	name: nls.localize2('oxygenChat', 'Chat'),
	containerIcon: oxygenViewIcon,
	ctorDescriptor: new SyncDescriptor(OxygenChatViewPane),
	canToggleVisibility: false,
	canMoveView: true,
	order: 0,
}], viewContainer);


interface ChatMessage {
	id: string;
	role: 'user' | 'assistant';
	content: string;
	isStreaming: boolean;
}

class OxygenChatViewPane extends ViewPane {

	private container!: HTMLElement;
	private messagesContainer!: HTMLElement;
	private inputArea!: HTMLTextAreaElement;
	private sendButton!: HTMLButtonElement;
	private messages: ChatMessage[] = [];
	private history: OxygenChatMessage[] = [];
	private currentCts: CancellationTokenSource | undefined;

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
		@ITelemetryService telemetryService: ITelemetryService,
		@IHoverService hoverService: IHoverService,
		@IOxygenService private readonly oxygenService: IOxygenService,
	) {
		super(options, keybindingService, contextMenuService, configurationService, contextKeyService, viewDescriptorService, instantiationService, openerService, themeService, telemetryService, hoverService);
	}

	protected override renderBody(parent: HTMLElement): void {
		super.renderBody(parent);

		this.container = parent;
		this.container.classList.add('oxygen-chat-container');

		// CSS
		const style = document.createElement('style');
		style.textContent = `
			.oxygen-chat-container {
				display: flex;
				flex-direction: column;
				height: 100%;
				overflow: hidden;
				font-family: var(--vscode-font-family);
				font-size: var(--vscode-font-size);
			}
			.oxygen-messages {
				flex: 1;
				overflow-y: auto;
				padding: 12px;
			}
			.oxygen-message {
				margin-bottom: 16px;
				line-height: 1.5;
			}
			.oxygen-message-role {
				font-weight: bold;
				margin-bottom: 4px;
				color: var(--vscode-foreground);
				opacity: 0.7;
				font-size: 11px;
				text-transform: uppercase;
			}
			.oxygen-message-content {
				color: var(--vscode-foreground);
				white-space: pre-wrap;
				word-wrap: break-word;
			}
			.oxygen-message-user .oxygen-message-content {
				background: var(--vscode-input-background);
				padding: 8px 12px;
				border-radius: 6px;
			}
			.oxygen-message-assistant .oxygen-message-content {
				padding: 4px 0;
			}
			.oxygen-input-area {
				display: flex;
				padding: 8px 12px;
				border-top: 1px solid var(--vscode-panel-border);
				gap: 8px;
				align-items: flex-end;
			}
			.oxygen-input {
				flex: 1;
				resize: none;
				border: 1px solid var(--vscode-input-border);
				background: var(--vscode-input-background);
				color: var(--vscode-input-foreground);
				padding: 8px;
				border-radius: 4px;
				font-family: var(--vscode-font-family);
				font-size: var(--vscode-font-size);
				min-height: 36px;
				max-height: 150px;
				outline: none;
			}
			.oxygen-input:focus {
				border-color: var(--vscode-focusBorder);
			}
			.oxygen-send-btn {
				background: var(--vscode-button-background);
				color: var(--vscode-button-foreground);
				border: none;
				padding: 8px 16px;
				border-radius: 4px;
				cursor: pointer;
				font-size: var(--vscode-font-size);
				white-space: nowrap;
			}
			.oxygen-send-btn:hover {
				background: var(--vscode-button-hoverBackground);
			}
			.oxygen-send-btn:disabled {
				opacity: 0.5;
				cursor: not-allowed;
			}
			.oxygen-welcome {
				display: flex;
				flex-direction: column;
				align-items: center;
				justify-content: center;
				height: 100%;
				opacity: 0.6;
				text-align: center;
				padding: 20px;
			}
			.oxygen-welcome h2 {
				margin-bottom: 8px;
				font-weight: 500;
			}
			.oxygen-cursor-blink {
				animation: blink 1s step-end infinite;
			}
			@keyframes blink {
				50% { opacity: 0; }
			}
		`;
		this.container.appendChild(style);

		// Messages area
		this.messagesContainer = document.createElement('div');
		this.messagesContainer.className = 'oxygen-messages';
		this.container.appendChild(this.messagesContainer);

		// Welcome message
		this.renderWelcome();

		// Input area
		const inputArea = document.createElement('div');
		inputArea.className = 'oxygen-input-area';

		this.inputArea = document.createElement('textarea');
		this.inputArea.className = 'oxygen-input';
		this.inputArea.placeholder = 'Ask Oxygen AI...';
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

		this.sendButton = document.createElement('button');
		this.sendButton.className = 'oxygen-send-btn';
		this.sendButton.textContent = 'Send';
		this.sendButton.addEventListener('click', () => this.handleSend());

		inputArea.appendChild(this.inputArea);
		inputArea.appendChild(this.sendButton);
		this.container.appendChild(inputArea);
	}

	private renderWelcome(): void {
		this.messagesContainer.innerHTML = '';
		const welcome = document.createElement('div');
		welcome.className = 'oxygen-welcome';
		welcome.innerHTML = `<h2>Oxygen AI</h2><p>Ask me anything about your code.</p>`;
		this.messagesContainer.appendChild(welcome);
	}

	private async handleSend(): Promise<void> {
		const text = this.inputArea.value.trim();
		if (!text) { return; }

		// Clear welcome on first message
		if (this.messages.length === 0) {
			this.messagesContainer.innerHTML = '';
		}

		// Add user message
		const userMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: text, isStreaming: false };
		this.messages.push(userMsg);
		this.renderMessage(userMsg);

		// Add placeholder assistant message
		const assistantMsg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '', isStreaming: true };
		this.messages.push(assistantMsg);
		const assistantEl = this.renderMessage(assistantMsg);

		// Clear input
		this.inputArea.value = '';
		this.inputArea.style.height = 'auto';
		this.sendButton.disabled = true;

		// Cancel any ongoing request
		this.currentCts?.cancel();
		this.currentCts = new CancellationTokenSource();
		const token = this.currentCts.token;

		try {
			for await (const chunk of this.oxygenService.sendMessage(text, this.history, token)) {
				if (token.isCancellationRequested) { break; }
				if (chunk.type === 'text') {
					assistantMsg.content += chunk.content;
					this.updateMessageContent(assistantEl, assistantMsg.content);
				} else if (chunk.type === 'error') {
					assistantMsg.content += `\n\nError: ${chunk.content}`;
					this.updateMessageContent(assistantEl, assistantMsg.content);
				}
			}
		} catch (err) {
			assistantMsg.content += `\n\nError: ${err instanceof Error ? err.message : 'Unknown error'}`;
			this.updateMessageContent(assistantEl, assistantMsg.content);
		}

		assistantMsg.isStreaming = false;
		this.sendButton.disabled = false;

		// Update history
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
		roleLabel.textContent = msg.role === 'user' ? 'You' : 'Oxygen AI';

		const content = document.createElement('div');
		content.className = 'oxygen-message-content';
		content.textContent = msg.content;

		if (msg.isStreaming && !msg.content) {
			const cursor = document.createElement('span');
			cursor.className = 'oxygen-cursor-blink';
			cursor.textContent = '\u258C'; // block cursor
			content.appendChild(cursor);
		}

		el.appendChild(roleLabel);
		el.appendChild(content);
		this.messagesContainer.appendChild(el);
		this.scrollToBottom();

		return el;
	}

	private updateMessageContent(el: HTMLElement, content: string): void {
		const contentEl = el.querySelector('.oxygen-message-content');
		if (contentEl) {
			contentEl.textContent = content;
		}
		this.scrollToBottom();
	}

	private scrollToBottom(): void {
		this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
	}

	protected override layoutBody(height: number, width: number): void {
		super.layoutBody(height, width);
	}
}
