/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IOxygenService, OxygenChatMessage, OxygenStreamChunk } from '../common/oxygenService.js';
import { OXYGEN_BACKEND_DEFAULT_URL } from '../common/oxygenConstants.js';

export class OxygenBackendService implements IOxygenService {
	readonly _serviceBrand: undefined;

	constructor(
		@IConfigurationService private readonly configService: IConfigurationService,
	) { }

	private get backendUrl(): string {
		return this.configService.getValue<string>('oxygen.backend.url') || OXYGEN_BACKEND_DEFAULT_URL;
	}

	private get provider(): string {
		return this.configService.getValue<string>('oxygen.provider') || 'anthropic';
	}

	private get model(): string {
		return this.configService.getValue<string>('oxygen.model') || 'claude-sonnet-4-20250514';
	}

	private get apiKey(): string {
		const provider = this.provider;
		return this.configService.getValue<string>(`oxygen.apiKeys.${provider}`) || '';
	}

	async *sendMessage(message: string, history: OxygenChatMessage[], token: CancellationToken): AsyncIterable<OxygenStreamChunk> {
		const messages = [
			...history,
			{ role: 'user' as const, content: message },
		];

		const abortController = new AbortController();
		token.onCancellationRequested(() => abortController.abort());

		let response: Response;
		try {
			response = await fetch(`${this.backendUrl}/v1/chat`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {}),
				},
				body: JSON.stringify({
					messages,
					provider: this.provider,
					model: this.model,
				}),
				signal: abortController.signal,
			});
		} catch (err) {
			yield { type: 'error', content: `Failed to connect to Oxygen backend at ${this.backendUrl}. Is the backend running?` };
			return;
		}

		if (!response.ok) {
			yield { type: 'error', content: `Backend returned ${response.status}: ${response.statusText}` };
			return;
		}

		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) { break; }

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split('\n');
				buffer = lines.pop() || '';

				for (const line of lines) {
					if (token.isCancellationRequested) { return; }
					if (line.startsWith('data: ')) {
						const data = line.slice(6).trim();
						if (data === '[DONE]') { return; }
						try {
							yield JSON.parse(data) as OxygenStreamChunk;
						} catch {
							// skip malformed chunks
						}
					}
				}
			}
		} finally {
			reader.releaseLock();
		}
	}

	async *getCompletions(prefix: string, suffix: string, language: string, token: CancellationToken): AsyncIterable<string> {
		const abortController = new AbortController();
		token.onCancellationRequested(() => abortController.abort());

		let response: Response;
		try {
			response = await fetch(`${this.backendUrl}/v1/completions`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {}),
				},
				body: JSON.stringify({
					prefix,
					suffix,
					language,
					provider: this.provider,
					model: this.model,
				}),
				signal: abortController.signal,
			});
		} catch {
			return;
		}

		if (!response.ok) { return; }

		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) { break; }

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split('\n');
				buffer = lines.pop() || '';

				for (const line of lines) {
					if (token.isCancellationRequested) { return; }
					if (line.startsWith('data: ')) {
						const data = line.slice(6).trim();
						if (data === '[DONE]') { return; }
						try {
							const parsed = JSON.parse(data);
							if (parsed.text) {
								yield parsed.text;
							}
						} catch {
							// skip malformed
						}
					}
				}
			}
		} finally {
			reader.releaseLock();
		}
	}
}
