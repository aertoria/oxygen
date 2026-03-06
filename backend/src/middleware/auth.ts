/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';

export function registerAuthMiddleware(app: FastifyInstance, secret: string) {
	app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
		// Skip health check
		if (request.url === '/health') {
			return;
		}

		const authHeader = request.headers.authorization;
		if (!authHeader || authHeader !== `Bearer ${secret}`) {
			return reply.status(401).send({ error: 'Unauthorized' });
		}
	});
}
