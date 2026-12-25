import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import FileWriteError from '../../src/support/FileWriteError.ts';

describe('FileWriteError', () => {
	it('carries the file path and the original error', () => {
		// Given an error wrapping a failed write
		const cause = new Error('disk full');
		const error = new FileWriteError('/tmp/out.bin', cause);
		// Then the path, the cause and both in the message are available
		assert.equal(error.path, '/tmp/out.bin');
		assert.equal(error.cause, cause);
		assert.equal(error.message, 'Failed to write file /tmp/out.bin: disk full');
	});

	it('is a named Error', () => {
		// Given a file write error
		const error = new FileWriteError('/tmp/out.bin', new Error('disk full'));
		// Then it is an Error that labels itself in stack traces and logs
		assert.ok(error instanceof Error);
		assert.equal(error.name, 'FileWriteError');
	});
});
