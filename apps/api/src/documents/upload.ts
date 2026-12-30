import path from 'node:path';
import type { RequestHandler } from 'express';
import multer, { MulterError } from 'multer';
import { HttpError } from '../errors.ts';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // the database enforces the same limit

const TEXT_TYPES: Record<string, string> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.txt': 'text/plain',
};

const parse = multer({
  storage: multer.memoryStorage(), // the file goes straight to the database
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 210, fieldSize: 2000 },
}).single('file');

/** Reads one uploaded file and its form fields. Must run after the role check. */
export const readUpload: RequestHandler = (req, res, next) => {
  parse(req, res, (error: unknown) => {
    if (error instanceof MulterError) {
      return next(
        error.code === 'LIMIT_FILE_SIZE'
          ? new HttpError(413, 'Files can be at most 10 MB.')
          : new HttpError(400, 'The upload could not be read.'),
      );
    }
    if (error) return next(new HttpError(400, 'The upload could not be read.'));
    next();
  });
};

/**
 * Works out the type from the file itself. The type sent by the browser is ignored,
 * because whoever sends the request chooses it.
 */
export function detectMediaType(fileName: string, content: Buffer): string {
  if (content.length === 0) throw new HttpError(400, 'This file is empty.');
  const extension = path.extname(fileName).toLowerCase();
  if (extension === '.pdf') {
    // The PDF header may come after a little other data.
    if (content.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
    throw new HttpError(415, 'This file is named .pdf but is not a PDF.');
  }
  const type = TEXT_TYPES[extension];
  if (!type) throw new HttpError(415, 'Choose a PDF, Markdown or text file.');
  return type;
}
