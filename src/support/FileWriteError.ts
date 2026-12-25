/**
 * Error raised when a download's target file cannot be opened or written, for
 * example because of a missing directory, denied permission or a full disk. The
 * original file system error is available as `cause`.
 */
export default class FileWriteError extends Error {
	public constructor(
		public readonly path: string,
		cause: Error,
	) {
		super(`Failed to write file ${path}: ${cause.message}`, { cause });
		this.name = 'FileWriteError';
	}
}
