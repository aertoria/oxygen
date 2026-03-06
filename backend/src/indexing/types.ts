/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface ChunkWithEmbedding {
	content: string;
	filePath: string;
	startLine: number;
	endLine: number;
	type: string;
	language: string;
	name?: string;
	embedding: number[];
}

export interface SearchResult {
	filePath: string;
	startLine: number;
	endLine: number;
	content: string;
	type: string;
	language: string;
	name?: string;
	score: number;
}
