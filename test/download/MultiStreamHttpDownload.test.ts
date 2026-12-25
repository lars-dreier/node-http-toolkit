import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import MultiStreamHttpDownload from '../../src/download/MultiStreamHttpDownload.ts';
import FileWriteError from '../../src/support/FileWriteError.ts';
import TestHelper from '../TestHelper.ts';

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('MultiStreamHttpDownload', () => {
	let server: http.Server | undefined;
	let download: MultiStreamHttpDownload | undefined;
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-stream-test-'));
	});

	afterEach(async () => {
		// Stopping clears the retry interval, which would otherwise keep the process alive.
		download?.stop();
		download = undefined;
		fs.rmSync(tempDir, { recursive: true, force: true });
		if (server === undefined) {
			return;
		}
		const running: http.Server = server;
		server = undefined;
		const closed = new Promise<void>((resolve) => running.close(() => resolve()));
		running.closeAllConnections();
		await closed;
	});

	it('fails once instead of retrying when a segment file cannot be written', { timeout: 5000 }, async () => {
		// Given a range-capable server and a target directory that vanishes before the segment file is opened
		const started = await TestHelper.startLoopbackServer((req, res) => {
			if (req.headers.range === undefined) {
				res.writeHead(200, { 'accept-ranges': 'bytes', 'content-length': '10' });
			}
			else {
				res.writeHead(206, { 'content-range': 'bytes 0-9/10', 'content-length': '10' });
			}
			res.end('helloworld');
		});
		server = started.server;

		const errors: Error[] = [];
		let streamErrors: number = 0;
		let completions: number = 0;
		const active = new MultiStreamHttpDownload(`${started.url}/`, path.join(tempDir, 'out.bin'));
		download = active;
		active.onStreamStart = () => fs.rmSync(tempDir, { recursive: true, force: true });
		active.onStreamError = () => streamErrors++;
		active.onComplete = () => completions++;

		// When the segment fails to write
		await new Promise<void>((resolve) => {
			active.onError = (_d, error) => {
				errors.push(error);
				resolve();
			};
			active.start();
		});
		await delay(50);

		// Then the whole download fails exactly once and no retry is scheduled
		assert.equal(errors.length, 1);
		assert.ok(errors[0] instanceof FileWriteError);
		assert.equal(streamErrors, 0);
		assert.equal(completions, 0);
		assert.equal(active.isDownloading, false);
	});
});
