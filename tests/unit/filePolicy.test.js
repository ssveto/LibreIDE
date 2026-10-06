import { describe, it, expect } from 'vitest';
import { MAX_FILE_BYTES, isTextName, looksBinary } from '../../main/filePolicy.js';

describe('filePolicy', () => {
  it('exposes one shared size cap', () => {
    expect(MAX_FILE_BYTES).toBe(2 * 1024 * 1024);
  });

  it('recognizes extensionless and dotfile text names', () => {
    expect(isTextName('Dockerfile')).toBe(true);
    expect(isTextName('Makefile')).toBe(true);
    expect(isTextName('.gitignore')).toBe(true);
    expect(isTextName('.env')).toBe(true);
    expect(isTextName('image.png')).toBe(false);
    expect(isTextName('archive.bin')).toBe(false);
  });

  it('detects binary content via NUL and control-byte ratio', () => {
    expect(looksBinary(Buffer.from('plain text\n'))).toBe(false);
    expect(looksBinary(Buffer.from([0x7b, 0x00, 0x7d]))).toBe(true);
    expect(looksBinary(Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]))).toBe(true);
    expect(looksBinary(Buffer.alloc(0))).toBe(false);
    expect(looksBinary(null)).toBe(false);
  });
});
