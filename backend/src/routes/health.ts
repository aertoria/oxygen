/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FastifyInstance } from 'fastify';
import { ProviderRegistry } from '../providers/registry.js';

export async function healthRoutes(app: FastifyInstance, registry: ProviderRegistry) {
	app.get('/health', async () => {
		return {
			status: 'ok',
			service: 'oxygen-backend',
			version: '0.1.0',
			providers: registry.list(),
		};
	});
}
