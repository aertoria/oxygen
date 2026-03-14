/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as nls from '../../../../nls.js';
import { registerSingleton, InstantiationType } from '../../../../platform/instantiation/common/extensions.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { IOxygenService } from '../common/oxygenService.js';
import { OxygenBackendService } from './oxygenBackendService.js';

// Register the Oxygen service
registerSingleton(IOxygenService, OxygenBackendService, InstantiationType.Delayed);

// Import sub-contributions
import './oxygenSidebar.js';
import './oxygenSidebarActions.js';
import './oxygenInlineCompletionService.js';

// Register configuration schema
Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'oxygen',
	title: nls.localize('oxygen', 'Oxygen Coding Agent'),
	type: 'object',
	properties: {
		'oxygen.backend.url': {
			type: 'string',
			default: 'http://127.0.0.1:18620',
			description: nls.localize('oxygen.backend.url', 'URL of the Oxygen Coding Agent backend service'),
		},
		'oxygen.provider': {
			type: 'string',
			enum: ['anthropic', 'google', 'openai'],
			default: 'google',
			description: nls.localize('oxygen.provider', 'Default LLM provider'),
		},
		'oxygen.model': {
			type: 'string',
			default: 'gemini-2.5-pro',
			description: nls.localize('oxygen.model', 'Default model for chat and completions'),
		},
		'oxygen.completions.enabled': {
			type: 'boolean',
			default: true,
			description: nls.localize('oxygen.completions.enabled', 'Enable inline AI code completions'),
		},
		'oxygen.apiKeys.anthropic': {
			type: 'string',
			default: '',
			description: nls.localize('oxygen.apiKeys.anthropic', 'Anthropic API key (stored locally)'),
		},
		'oxygen.apiKeys.google': {
			type: 'string',
			default: '',
			description: nls.localize('oxygen.apiKeys.google', 'Google Gemini API key (stored locally)'),
		},
		'oxygen.apiKeys.google': {
			type: 'string',
			default: '',
			description: nls.localize('oxygen.apiKeys.google', 'Google Gemini API key (stored locally)'),
		},
		'oxygen.apiKeys.openai': {
			type: 'string',
			default: '',
			description: nls.localize('oxygen.apiKeys.openai', 'OpenAI API key (stored locally)'),
		},
	},
});
