import type { DocumentDetails } from './api.ts';

export const STATUS_LABELS: Record<DocumentDetails['status'], string> = {
  pending: 'Waiting',
  processing: 'Processing',
  ready: 'Ready',
  failed: 'Failed',
};

export const isUnfinished = (doc: DocumentDetails) =>
  doc.status === 'pending' || doc.status === 'processing';

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
