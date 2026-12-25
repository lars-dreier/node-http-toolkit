import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import type * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import HttpDownload from '../../src/download/HttpDownload.ts';
import FileWriteError from '../../src/support/FileWriteError.ts';
import TestHelper from '../TestHelper.ts';

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('HttpDownload', () => {
	let server: http.Server | undefined;
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'http-download-test-'));
	});

	afterEach(async () => {
		fs.rmSync(tempDir, { recursive: true, force: true });
		if (server === undefined) {
			return;
		}
		const running: http.Server = server;
		server = undefined;
		await new Promise<void>((resolve) => running.close(() => resolve()));
	});

	it('downloads a chunked 200 that omits content-length as a single stream', async () => {
		// Given a server that replies 200 with a chunked body and no content-length
		const started = await TestHelper.startLoopbackServer((_req, res) => {
			res.writeHead(200, { 'content-type': 'text/plain' });
			res.write('hello ');
			res.end('world');
		});
		server = started.server;

		const destination: string = path.join(tempDir, 'chunked.txt');
		const download = new HttpDownload(`${started.url}/`, destination);

		// When the download runs to completion
		await new Promise<void>((resolve, reject) => {
			download.onComplete = () => resolve();
			download.onError = (_d, error) => reject(error);
			download.start();
		});

		// Then the full body is written and the total size is reported as unknown (0)
		assert.equal(fs.readFileSync(destination, 'utf8'), 'hello world');
		assert.equal(download.totalBytes, 0);
		assert.equal(download.downloadedBytes, 11);
		assert.equal(download.isComplete, true);
	});

	it('destroys the response when its size cannot be parsed', async () => {
		// Given a 206 with no content-length whose body never finishes
		let serverResponse: http.ServerResponse | undefined;
		let closedBeforeEnd: boolean = false;
		const started = await TestHelper.startLoopbackServer((_req, res) => {
			serverResponse = res;
			res.on('close', () => {
				closedBeforeEnd = !res.writableEnded;
			});
			res.writeHead(206, { 'content-range': 'bytes 0-9/100' });
			res.write('partial');
		});
		server = started.server;

		// When the download fails on the unparseable size
		const download = new HttpDownload(`${started.url}/`, path.join(tempDir, 'partial.bin'));
		const error: Error = await new Promise<Error>((resolve, reject) => {
			download.onComplete = () => reject(new Error('Expected the download to fail.'));
			download.onError = (_d, failure) => resolve(failure);
			download.start();
		});
		await delay(50);
		serverResponse?.end();

		// Then the error is reported and the client closed the connection without waiting for the body
		assert.match(error.message, /Missing content length header\./);
		assert.equal(closedBeforeEnd, true);
	});

	it('reports a single error when the target file cannot be opened', { timeout: 5000 }, async () => {
		// Given a destination inside a directory that does not exist
		const started = await TestHelper.startLoopbackServer((_req, res) => {
			res.writeHead(200, { 'content-length': '5' });
			res.end('hello');
		});
		server = started.server;
		const destination: string = path.join(tempDir, 'missing', 'out.bin');
		const download = new HttpDownload(`${started.url}/`, destination);
		const errors: Error[] = [];
		let completions: number = 0;
		download.onComplete = () => completions++;

		// When the download runs, leaving time for a late second callback
		await new Promise<void>((resolve) => {
			download.onError = (_d, error) => {
				errors.push(error);
				resolve();
			};
			download.start();
		});
		await delay(50);

		// Then the write failure is reported exactly once and the download has ended
		assert.equal(errors.length, 1);
		const error: Error | undefined = errors[0];
		assert.ok(error instanceof FileWriteError);
		assert.equal(error.path, destination);
		assert.equal((error.cause as NodeJS.ErrnoException).code, 'ENOENT');
		assert.equal(completions, 0);
		assert.equal(download.isDownloading, false);
		assert.equal(download.isComplete, false);
	});

	it('reports a dropped connection once and not as a file error', { timeout: 5000 }, async () => {
		// Given a server that drops the connection halfway through the body
		const started = await TestHelper.startLoopbackServer((_req, res) => {
			res.writeHead(200, { 'content-length': '10' });
			res.write('hello');
			setTimeout(() => res.destroy(), 20);
		});
		server = started.server;
		const download = new HttpDownload(`${started.url}/`, path.join(tempDir, 'dropped.bin'));
		const errors: Error[] = [];
		let completions: number = 0;
		download.onComplete = () => completions++;

		// When the download runs, leaving time for a late second callback
		await new Promise<void>((resolve) => {
			download.onError = (_d, error) => {
				errors.push(error);
				resolve();
			};
			download.start();
		});
		await delay(50);

		// Then the connection error is reported exactly once
		assert.equal(errors.length, 1);
		assert.equal((errors[0] as NodeJS.ErrnoException).code, 'ECONNRESET');
		assert.equal(completions, 0);
	});

	it('fires neither onComplete nor onError when stopped', { timeout: 5000 }, async () => {
		// Given a download whose body never finishes
		const started = await TestHelper.startLoopbackServer((_req, res) => {
			res.writeHead(200, { 'content-length': '10' });
			res.write('hello');
		});
		server = started.server;
		const download = new HttpDownload(`${started.url}/`, path.join(tempDir, 'stopped.bin'));
		let callbacks: number = 0;
		download.onComplete = () => callbacks++;
		download.onError = () => callbacks++;

		// When it is stopped after the first chunk
		await new Promise<void>((resolve) => {
			download.onProgress = () => {
				download.stop();
				resolve();
			};
			download.start();
		});
		await delay(50);

		// Then no terminal callback fires
		assert.equal(callbacks, 0);
		assert.equal(download.isDownloading, false);
		assert.equal(download.isComplete, false);
	});
});
