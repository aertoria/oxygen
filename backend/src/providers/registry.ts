/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { LLMProvider } from './types.js';
import { AnthropicProvider } from './anthropic.js';
import { OpenAIProvider } from './openai.js';
import { OxygenBackendConfig } from '../config.js';

export class ProviderRegistry {
	private providers = new Map<string, LLMProvider>();

	constructor(config: OxygenBackendConfig) {
		if (config.apiKeys.anthropic) {
			this.providers.set('anthropic', new AnthropicProvider(config.apiKeys.anthropic));
		}
		if (config.apiKeys.openai) {
			this.providers.set('openai', new OpenAIProvider(config.apiKeys.openai));
		}
	}

	get(id: string): LLMProvider {
		const provider = this.providers.get(id);
		if (!provider) {
			const available = Array.from(this.providers.keys()).join(', ');
			throw new Error(`Provider "${id}" not configured. Available: ${available || 'none (set API keys)'}`);
		}
		return provider;
	}

	has(id: string): boolean {
		return this.providers.has(id);
	}

	list(): string[] {
		return Array.from(this.providers.keys());
	}
}
