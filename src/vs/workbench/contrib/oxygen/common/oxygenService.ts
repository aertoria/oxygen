/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { CancellationToken } from '../../../../base/common/cancellation.js';

export const IOxygenService = createDecorator<IOxygenService>('oxygenService');

export interface OxygenStreamChunk {
	type: 'text' | 'thinking' | 'tool_use' | 'done' | 'error';
	content: string;
}

export interface OxygenChatMessage {
	role: 'user' | 'assistant';
	content: string;
}

export interface OxygenConversation {
	id: string;
	messages: OxygenChatMessage[];
	title: string;
	createdAt: number;
}

export interface OxygenContextResult {
	filePath: string;
	startLine: number;
	endLine: number;
	content: string;
	score: number;
}

export interface OxygenRequestOptions {
	provider?: string;
	model?: string;
}

export interface OxygenRequestOptions {
	provider?: string;
	model?: string;
}

export interface IOxygenService {
	readonly _serviceBrand: undefined;

	sendMessage(message: string, history: OxygenChatMessage[], token: CancellationToken, options?: OxygenRequestOptions): AsyncIterable<OxygenStreamChunk>;
	getCompletions(prefix: string, suffix: string, language: string, token: CancellationToken, options?: OxygenRequestOptions): AsyncIterable<string>;
}
