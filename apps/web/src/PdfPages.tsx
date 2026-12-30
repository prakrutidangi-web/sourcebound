import { useEffect, useRef, useState } from 'react';
import {
  getDocument,
  GlobalWorkerOptions,
  TextLayer,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ApiError, toApiError } from './api.ts';
import { LoadError, Loading } from './ui.tsx';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Shows the original pages of a PDF, with selectable text on top of each image. */
export default function PdfPages({ url }: { url: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<ApiError>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let task: ReturnType<typeof getDocument> | undefined;
    (async () => {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new ApiError(response.status, 'The file could not be loaded.');
      const data = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      task = getDocument({ data });
      setPdf(await task.promise);
    })().catch((e: unknown) => {
      if (controller.signal.aborted) return;
      setError(
        e instanceof ApiError
          ? toApiError(e)
          : new ApiError(0, 'These pages could not be shown. Try the extracted text instead.'),
      );
    });
    return () => {
      controller.abort();
      setPdf(undefined);
      void task?.destroy();
    };
  }, [url, attempt]);

  if (error) {
    const retry = () => {
      setError(undefined);
      setAttempt((n) => n + 1);
    };
    return <LoadError error={error} onRetry={retry} />;
  }
  if (!pdf) return <Loading label="Loading pages…" />;
  return Array.from({ length: pdf.numPages }, (_, i) => (
    <PdfPage key={i + 1} pdf={pdf} number={i + 1} />
  ));
}

/** Draws a page once it is about to scroll into view, so long PDFs stay fast. */
function PdfPage({ pdf, number }: { pdf: PDFDocumentProxy; number: number }) {
  const holder = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const textLayer = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [failed, setFailed] = useState(false);
  // Letter shape until the real size is known, so the scroll bar barely moves.
  const [ratio, setRatio] = useState(8.5 / 11);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setNear(true);
      },
      { rootMargin: '800px' },
    );
    observer.observe(holder.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    const width = holder.current!.clientWidth;
    const text = textLayer.current!;
    let cancelled = false;
    let stop = () => {};

    (async () => {
      const page: PDFPageProxy = await pdf.getPage(number);
      if (cancelled) return;
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width / original.width });
      setRatio(original.width / original.height);

      const sharpness = window.devicePixelRatio || 1;
      const target = canvas.current!;
      target.width = Math.floor(viewport.width * sharpness);
      target.height = Math.floor(viewport.height * sharpness);
      const drawing = page.render({
        canvas: target,
        viewport,
        transform: [sharpness, 0, 0, sharpness, 0, 0],
      });

      text.replaceChildren();
      text.style.setProperty('--total-scale-factor', String(viewport.scale));
      const layer = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: text,
        viewport,
      });
      stop = () => {
        drawing.cancel();
        layer.cancel();
      };
      await Promise.all([drawing.promise, layer.render()]);
    })().catch((error: unknown) => {
      if (cancelled) return;
      console.error(`page ${number} could not be drawn`, error);
      setFailed(true);
    });

    return () => {
      cancelled = true;
      stop();
    };
  }, [near, pdf, number]);

  return (
    <section
      ref={holder}
      className="paper pdf-page"
      style={{ aspectRatio: ratio }}
      aria-label={`Page ${number}`}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <div ref={textLayer} className="textLayer" />
      {failed && <p className="field-error">This page could not be shown.</p>}
    </section>
  );
}
