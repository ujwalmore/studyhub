import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function hasPdfHeader(bytes) {
  // The %PDF- header is normally at byte 0, but the spec tolerates leading
  // junk; search the first KiB like PDF.js does.
  const limit = Math.min(bytes.length, 1024);
  const needle = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  for (let i = 0; i + needle.length <= limit; i += 1) {
    if (needle.every((byte, j) => bytes[i + j] === byte)) return true;
  }
  return false;
}

function pdfLoadError(message, { reason, status = null, corrupt = false, sourceType = '' } = {}) {
  const error = new Error(message);
  error.reason = reason;
  error.status = status;
  error.corrupt = corrupt;
  error.sourceType = sourceType;
  return error;
}

/**
 * In-app PDF renderer for iPhone/iPad Safari, where blob: PDFs in an
 * <iframe> commonly render as a blank white page. Pages are drawn to
 * <canvas> by the bundled PDF.js worker instead of the browser's PDF plugin.
 *
 * Fast path: the first page is sized/rendered as soon as the document opens;
 * other pages render only when scrolled near (IntersectionObserver), so a
 * 100-page PYQ does not rasterise every page up front. The caller keeps the
 * source Blob cached, so reopening does not refetch the file.
 *
 * Existing props are unchanged: blob, url, title, onDownload,
 * downloadLabel and className.
 *
 * Optional props:
 * - onRetryRequest(info): called when the student taps Try Again. This is
 *   how a short-lived signed URL gets refreshed instead of retrying the
 *   same expired link. `info` is { title, url, blob, reason, status,
 *   error, attempt }. Return a fresh URL string, a fresh Blob, or
 *   { url } / { blob } to load that source; return undefined if the parent
 *   updates the url/blob props itself; return false to cancel the retry.
 *   It may be async. Throwing keeps the error screen with the failure shown.
 * - onCorruptCache(info): called when a supplied Blob (or fetched bytes)
 *   is not a readable PDF, so the parent can evict that entry from its
 *   resource cache before the next open/retry. `info` is { title, url,
 *   blob, reason, error, sourceType }. `onCacheEvictRequest` is accepted
 *   as an alias and called with the same info if provided.
 * - onPageChange(page, numPages): called when the page indicator changes,
 *   including the initial page once the document is ready.
 */
export default function PdfCanvasViewer({
  blob = null,
  url = '',
  title = 'PDF',
  onDownload = null,
  downloadLabel = '↓ Download',
  className = '',
  onRetryRequest = null,
  onCorruptCache = null,
  onCacheEvictRequest = null,
  onPageChange = null,
}) {
  const scrollRef = useRef(null);
  const pageRefs = useRef(new Map());
  const canvasRefs = useRef(new Map());
  const renderTasksRef = useRef(new Map());
  const renderedKeysRef = useRef(new Map());
  const docRef = useRef(null);
  const loadingTaskRef = useRef(null);
  const loadGenerationRef = useRef(0);

  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [pageSizes, setPageSizes] = useState([]); // [{width,height}] at scale 1
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [visiblePages, setVisiblePages] = useState(() => new Set([1, 2]));
  const [retryKey, setRetryKey] = useState(0);
  const [firstPageReady, setFirstPageReady] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retrySource, setRetrySource] = useState(null);
  const errorInfoRef = useRef(null);
  const corruptNotifiedRef = useRef('');
  const currentPageRef = useRef(1);
  const numPagesRef = useRef(0);
  const intendedPageRef = useRef(null);
  const intendedUntilRef = useRef(0);
  const pageInputFocusedRef = useRef(false);
  const skipPageInputBlurRef = useRef(false);
  const scrollRafRef = useRef(0);
  const pendingZoomPageRef = useRef(null);
  const lastNotifiedPageRef = useRef('');
  const callbacksRef = useRef({});
  callbacksRef.current = { onRetryRequest, onCorruptCache, onCacheEvictRequest, onPageChange };
  // A fresh source returned by onRetryRequest applies only to the exact
  // blob/url props it was requested for; new props always win.
  const effectiveBlob = retrySource && retrySource.forBlob === blob && retrySource.forUrl === url
    ? retrySource.blob
    : blob;
  const effectiveUrl = retrySource && retrySource.forBlob === blob && retrySource.forUrl === url
    ? retrySource.url
    : url;

  const pageCssWidth = containerWidth
    ? Math.round(clamp(containerWidth - 24, 240, 920) * zoom)
    : 0;

  useEffect(() => { currentPageRef.current = currentPage; }, [currentPage]);
  useEffect(() => { numPagesRef.current = numPages; }, [numPages]);
  useEffect(() => {
    if (status !== 'ready' || !numPages) return;
    const key = `${currentPage}/${numPages}`;
    if (lastNotifiedPageRef.current === key) return;
    lastNotifiedPageRef.current = key;
    try { callbacksRef.current.onPageChange?.(currentPage, numPages); } catch { /* optional */ }
  }, [status, currentPage, numPages]);

  const setIndicatorPage = useCallback((pageNumber) => {
    const target = clamp(Math.round(pageNumber) || 1, 1, Math.max(1, numPagesRef.current || pageNumber));
    currentPageRef.current = target;
    setCurrentPage(target);
    if (!pageInputFocusedRef.current) setPageInput(String(target));
    return target;
  }, []);

  // Track the scroll container width (rotation / resize / modal opening).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const update = () => setContainerWidth(el.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [status]);

  const cancelRenders = useCallback(() => {
    for (const task of renderTasksRef.current.values()) {
      try { task.cancel(); } catch { /* already finished */ }
    }
    renderTasksRef.current.clear();
  }, []);

  const notifyCorruptCache = useCallback((info) => {
    const key = `${info.sourceType}:${info.url || ''}:${info.blob?.size || 0}:${info.blob?.type || ''}:${retryKey}`;
    if (corruptNotifiedRef.current === key) return;
    corruptNotifiedRef.current = key;
    for (const callback of [callbacksRef.current.onCorruptCache, callbacksRef.current.onCacheEvictRequest]) {
      if (typeof callback !== 'function') continue;
      try {
        const returned = callback(info);
        if (returned && typeof returned.catch === 'function') returned.catch(() => {});
      } catch (callbackError) {
        console.error('[StudyHub] PDF corrupt-cache callback failed', callbackError);
      }
    }
  }, [retryKey]);

  // Load the document. Free resources arrive as an already-cached Blob.
  // Paid files arrive as a short-lived signed URL: fetch the bytes straight
  // away (before the URL expires) and parse from memory. An HTTP error from
  // that fetch means the signed link is expired/forbidden, so retrying the
  // same URL through PDF.js cannot help; only a network/CORS failure falls
  // back to PDF.js range-loading the URL directly.
  useEffect(() => {
    const generation = loadGenerationRef.current + 1;
    loadGenerationRef.current = generation;
    let cancelled = false;
    const sourceBlob = effectiveBlob;
    const sourceUrl = effectiveUrl;

    setStatus('loading');
    setError('');
    errorInfoRef.current = null;
    setProgress(null);
    setNumPages(0);
    numPagesRef.current = 0;
    setPageSizes([]);
    setCurrentPage(1);
    currentPageRef.current = 1;
    setPageInput('1');
    setZoom(1);
    setVisiblePages(new Set([1, 2]));
    setFirstPageReady(false);
    intendedPageRef.current = null;
    lastNotifiedPageRef.current = '';
    renderedKeysRef.current.clear();
    cancelRenders();

    async function openDocument() {
      let source = null;
      let sourceType = '';
      if (sourceBlob) {
        sourceType = 'blob';
        // slice(): PDF.js transfers/detaches the buffer it is given; never
        // hand it the caller's cached bytes directly.
        const bytes = new Uint8Array(await sourceBlob.arrayBuffer());
        if (!bytes.byteLength || !hasPdfHeader(bytes)) {
          throw pdfLoadError('Cached file is not a readable PDF.', {
            reason: 'corrupt-cache', corrupt: true, sourceType,
          });
        }
        source = { data: bytes };
      } else if (sourceUrl) {
        sourceType = 'url';
        let response;
        try {
          response = await fetch(sourceUrl, { credentials: 'omit' });
        } catch {
          // Network/CORS: PDF.js may still range-load it.
          source = { url: sourceUrl, rangeChunkSize: 65536, disableAutoFetch: true };
        }
        if (response) {
          if (!response.ok) {
            throw pdfLoadError(`Signed PDF link returned HTTP ${response.status}.`, {
              reason: response.status === 401 || response.status === 403 || response.status === 410
                ? 'signed-url-expired'
                : 'http-error',
              status: response.status,
              sourceType,
            });
          }
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (!bytes.byteLength || !hasPdfHeader(bytes)) {
            throw pdfLoadError('Downloaded file is not a readable PDF.', {
              reason: 'corrupt-source', corrupt: true, sourceType,
            });
          }
          source = { data: bytes };
        }
      } else {
        throw pdfLoadError('No PDF source was provided.', { reason: 'no-source' });
      }
      if (cancelled || loadGenerationRef.current !== generation) return null;

      const loadingTask = pdfjsLib.getDocument({
        ...source,
        // Keep memory bounded on phones; canvas rendering does not need
        // the annotation/form layers.
        enableXfa: false,
      });
      loadingTaskRef.current = loadingTask;
      loadingTask.onProgress = ({ loaded, total }) => {
        if (cancelled || !total) return;
        setProgress(clamp(Math.round((loaded / total) * 100), 0, 100));
      };
      let doc;
      try {
        doc = await loadingTask.promise;
      } catch (loadError) {
        if (sourceType === 'blob' || loadError?.name === 'InvalidPDFException') {
          throw pdfLoadError(loadError?.message || 'PDF could not be parsed.', {
            reason: sourceType === 'blob' ? 'corrupt-cache' : 'corrupt-source',
            corrupt: true,
            sourceType,
          });
        }
        throw loadError;
      }
      if (cancelled || loadGenerationRef.current !== generation) {
        try { await doc.destroy(); } catch { /* ignore */ }
        return null;
      }
      docRef.current = doc;
      setNumPages(doc.numPages);
      numPagesRef.current = doc.numPages;

      // Size page 1 first so it can render immediately; assume the same
      // aspect ratio for the rest until each page is actually visited.
      const firstPage = await doc.getPage(1);
      const firstViewport = firstPage.getViewport({ scale: 1 });
      const firstSize = { width: firstViewport.width, height: firstViewport.height };
      if (cancelled || loadGenerationRef.current !== generation) return null;
      setPageSizes(Array.from({ length: doc.numPages }, () => firstSize));
      setStatus('ready');
      setProgress(null);
      return doc;
    }

    openDocument().catch((loadError) => {
      if (cancelled || loadGenerationRef.current !== generation) return;
      console.error('[StudyHub] PDF.js could not open this PDF', loadError);
      const info = {
        title,
        url: sourceUrl || '',
        blob: sourceBlob || null,
        reason: loadError?.reason || 'load-failed',
        status: loadError?.status || null,
        error: loadError,
        sourceType: loadError?.sourceType || (sourceBlob ? 'blob' : sourceUrl ? 'url' : ''),
      };
      errorInfoRef.current = info;
      if (loadError?.corrupt) notifyCorruptCache(info);
      setStatus('error');
      if (info.reason === 'signed-url-expired') {
        setError(callbacksRef.current.onRetryRequest
          ? 'This secure preview link has expired. Tap Try Again to get a fresh link.'
          : 'This secure preview link has expired. Please close and reopen the file to get a fresh link.');
      } else if (loadError?.corrupt) {
        setError(callbacksRef.current.onRetryRequest
          ? 'The saved copy of this PDF is damaged and has been cleared. Tap Try Again to fetch a fresh copy.'
          : 'The saved copy of this PDF is damaged and has been cleared. Please close and reopen the file.');
      } else {
        setError('This PDF could not be opened inside StudyHub. Please try again'
          + (onDownload ? ', or download it instead.' : '.'));
      }
    });

    return () => {
      cancelled = true;
      cancelRenders();
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task) task.destroy().catch(() => { /* ignore */ });
      const doc = docRef.current;
      docRef.current = null;
      if (doc) doc.destroy().catch(() => { /* ignore */ });
    };
    // title/onDownload/callback identities are not document sources.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveBlob, effectiveUrl, retryKey, cancelRenders, notifyCorruptCache]);

  const handleRetry = useCallback(async () => {
    if (retrying) return;
    const info = {
      ...(errorInfoRef.current || {}),
      title,
      url: effectiveUrl || '',
      blob: effectiveBlob || null,
      attempt: retryKey + 1,
    };
    setRetrying(true);
    try {
      const request = callbacksRef.current.onRetryRequest;
      if (typeof request === 'function') {
        const fresh = await request(info);
        if (fresh === false) return;
        if (typeof fresh === 'string' && fresh) {
          setRetrySource({ forBlob: blob, forUrl: url, blob: null, url: fresh });
        } else if (typeof Blob !== 'undefined' && fresh instanceof Blob) {
          setRetrySource({ forBlob: blob, forUrl: url, blob: fresh, url: '' });
        } else if (fresh && typeof fresh === 'object' && (fresh.url || fresh.blob)) {
          setRetrySource({
            forBlob: blob,
            forUrl: url,
            blob: fresh.blob || null,
            url: fresh.url || '',
          });
        }
        // undefined/null: parent refreshed the props itself (or the same
        // source is genuinely worth one more attempt).
      }
      setRetryKey((key) => key + 1);
    } catch (retryError) {
      console.error('[StudyHub] PDF retry request failed', retryError);
      setError(`Could not get a fresh preview link. ${retryError?.message || 'Please close and reopen the file.'}`);
    } finally {
      setRetrying(false);
    }
  }, [retrying, title, effectiveUrl, effectiveBlob, retryKey, blob, url]);

  // Which pages are near the viewport (render those, keep the rest as
  // lightweight placeholders), and which page the reader is on.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || status !== 'ready' || !numPages) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setVisiblePages(new Set(Array.from({ length: numPages }, (_, i) => i + 1)));
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      setVisiblePages((previous) => {
        const next = new Set(previous);
        let changed = false;
        for (const entry of entries) {
          const pageNumber = Number(entry.target.dataset.page);
          if (entry.isIntersecting && !next.has(pageNumber)) {
            next.add(pageNumber);
            changed = true;
          } else if (!entry.isIntersecting && next.has(pageNumber)) {
            // Drop far-away pages from the render window; the prune effect
            // below frees their canvas bitmaps (important on iPhone).
            next.delete(pageNumber);
            changed = true;
          }
        }
        return changed ? next : previous;
      });
      // Page indicator is handled by the scroll handler below. Using only
      // this observer's changed entries made the indicator (and therefore
      // Next/Previous) jump by more than one page during fast/smooth
      // scrolling, because unchanged visible pages were not in `entries`.
    }, { root, rootMargin: '900px 0px', threshold: [0.01, 0.35, 0.65] });

    for (const el of pageRefs.current.values()) observer.observe(el);
    return () => observer.disconnect();
  }, [status, numPages, pageSizes.length]);

  // Free canvas bitmaps for pages outside the render window so scrolling a
  // long PYQ does not keep every visited page rasterised in phone memory.
  useEffect(() => {
    for (const [pageNumber, canvas] of canvasRefs.current.entries()) {
      if (visiblePages.has(pageNumber) || !canvas.width) continue;
      const task = renderTasksRef.current.get(pageNumber);
      if (task) {
        try { task.cancel(); } catch { /* already finished */ }
        renderTasksRef.current.delete(pageNumber);
      }
      canvas.width = 0;
      canvas.height = 0;
      renderedKeysRef.current.delete(pageNumber);
    }
  }, [visiblePages]);

  // Rasterise visible pages at the current zoom / container width.
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || status !== 'ready' || !pageCssWidth) return undefined;
    let cancelled = false;
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2);

    async function renderPage(pageNumber) {
      const canvas = canvasRefs.current.get(pageNumber);
      if (!canvas) return;
      const key = `${pageNumber}:${pageCssWidth}:${dpr}`;
      if (renderedKeysRef.current.get(pageNumber) === key) return;

      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const baseViewport = page.getViewport({ scale: 1 });
      // Correct the placeholder aspect ratio for pages that differ from p.1.
      setPageSizes((previous) => {
        const existing = previous[pageNumber - 1];
        if (existing
          && Math.abs(existing.width - baseViewport.width) < 1
          && Math.abs(existing.height - baseViewport.height) < 1) return previous;
        const next = [...previous];
        next[pageNumber - 1] = { width: baseViewport.width, height: baseViewport.height };
        return next;
      });

      const scale = (pageCssWidth / baseViewport.width) * dpr;
      const viewport = page.getViewport({ scale });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = '100%';
      canvas.style.height = '100%';

      const previousTask = renderTasksRef.current.get(pageNumber);
      if (previousTask) {
        try { previousTask.cancel(); } catch { /* already finished */ }
      }
      const task = page.render({ canvasContext: canvas.getContext('2d'), viewport });
      renderTasksRef.current.set(pageNumber, task);
      try {
        await task.promise;
        if (!cancelled) {
          renderedKeysRef.current.set(pageNumber, key);
          if (pageNumber === 1) setFirstPageReady(true);
        }
      } catch (renderError) {
        // RenderingCancelledException is expected on zoom/scroll/unmount.
        if (renderError?.name !== 'RenderingCancelledException') {
          console.error('[StudyHub] PDF page render failed', pageNumber, renderError);
        }
      } finally {
        if (renderTasksRef.current.get(pageNumber) === task) {
          renderTasksRef.current.delete(pageNumber);
        }
      }
    }

    // Page 1 first, then the rest of the visible window in order.
    const ordered = [...visiblePages].sort((a, b) => a - b);
    (async () => {
      for (const pageNumber of ordered) {
        if (cancelled) return;
        // Sequential rendering keeps phone memory/CPU predictable.
        // eslint-disable-next-line no-await-in-loop
        await renderPage(pageNumber);
      }
    })();

    return () => { cancelled = true; };
  }, [status, numPages, pageCssWidth, visiblePages]);

  const goToPage = useCallback((pageNumber, behavior = 'smooth') => {
    const total = Math.max(1, numPagesRef.current || numPages || 1);
    const target = clamp(Math.round(pageNumber) || 1, 1, total);
    intendedPageRef.current = target;
    intendedUntilRef.current = Date.now() + 1500;
    setIndicatorPage(target);
    setVisiblePages((previous) => new Set(
      [...previous, target - 1, target, target + 1].filter((page) => page >= 1 && page <= total),
    ));
    const root = scrollRef.current;
    const pageEl = pageRefs.current.get(target);
    if (root && pageEl) {
      // Scroll only the PDF container. scrollIntoView also scrolls the
      // outer page/modal, which shifted the toolbar on phones.
      root.scrollTo({ top: Math.max(0, pageEl.offsetTop - 12), behavior });
    }
    return target;
  }, [numPages, setIndicatorPage]);

  const stepPage = useCallback((delta) => {
    // Always exactly one page from the indicator's current value, using a
    // ref so rapid taps cannot reuse a stale render's page.
    goToPage(currentPageRef.current + delta);
  }, [goToPage]);

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const root = scrollRef.current;
      const total = numPagesRef.current;
      if (!root || !total) return;
      const anchor = root.scrollTop + Math.min(180, root.clientHeight * 0.35);
      let page = 1;
      for (let pageNumber = 1; pageNumber <= total; pageNumber += 1) {
        const el = pageRefs.current.get(pageNumber);
        if (!el) continue;
        if (el.offsetTop <= anchor) page = pageNumber;
        else break;
      }
      const intended = intendedPageRef.current;
      if (intended && Date.now() < intendedUntilRef.current && page !== intended) {
        // Smooth Next/Previous passes intermediate pages; keep the
        // indicator on the destination so another tap steps one more.
        return;
      }
      intendedPageRef.current = null;
      if (page !== currentPageRef.current) setIndicatorPage(page);
    });
  }, [setIndicatorPage]);

  useEffect(() => () => {
    if (scrollRafRef.current) window.cancelAnimationFrame(scrollRafRef.current);
  }, []);

  const commitPageInput = useCallback(() => {
    const parsed = Number(pageInput);
    if (!pageInput || !Number.isFinite(parsed)) {
      setPageInput(String(currentPageRef.current));
      return;
    }
    goToPage(parsed);
  }, [pageInput, goToPage]);

  const changeZoom = useCallback((nextZoom) => {
    pendingZoomPageRef.current = currentPageRef.current;
    renderedKeysRef.current.clear();
    setZoom(clamp(Math.round(nextZoom * 100) / 100, 0.6, 2.5));
  }, []);

  // Keep the reader on the same page after zoom reflows page heights.
  useEffect(() => {
    if (status !== 'ready' || !pageCssWidth || !pendingZoomPageRef.current) return undefined;
    const page = pendingZoomPageRef.current;
    const frame = window.requestAnimationFrame(() => {
      pendingZoomPageRef.current = null;
      goToPage(page, 'auto');
    });
    return () => window.cancelAnimationFrame(frame);
  }, [status, pageCssWidth, goToPage]);

  if (status === 'error') {
    return (
      <div className={`flex items-center justify-center p-4 ${className}`}>
        <div className="bg-white shadow-soft rounded-[2rem] p-6 max-w-md w-full text-center">
          <div className="text-5xl" aria-hidden="true">📄</div>
          <b className="block text-lg mt-3">Could not open preview</b>
          <p className="text-sm text-slate-600 mt-2">{error}</p>
          <div className={`grid gap-2 mt-5 ${onDownload ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              disabled={retrying}
              onClick={handleRetry}
              className="py-3 rounded-full bg-violet-700 text-white font-black disabled:opacity-50"
            >
              {retrying ? 'Refreshing…' : 'Try Again'}
            </button>
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="py-3 rounded-full bg-violet-100 text-violet-800 font-black"
              >
                {downloadLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex min-h-0 flex-col bg-violet-50/60 ${className}`}>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-1.5 border-b border-violet-100 bg-white/95 px-2 py-2 text-sm font-extrabold text-violet-900">
        <button
          type="button"
          aria-label="Previous page"
          disabled={currentPage <= 1}
          onClick={() => stepPage(-1)}
          className="h-10 w-10 rounded-full bg-violet-50 disabled:opacity-35"
        >
          ‹
        </button>
        <label className="flex items-center gap-1">
          <span className="sr-only">Page</span>
          <input
            value={pageInput}
            inputMode="numeric"
            aria-label={`Page number, ${numPages || '…'} pages total`}
            onFocus={(event) => { pageInputFocusedRef.current = true; event.target.select(); }}
            onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, '').slice(0, 5))}
            onBlur={() => {
              pageInputFocusedRef.current = false;
              if (skipPageInputBlurRef.current) { skipPageInputBlurRef.current = false; return; }
              commitPageInput();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                skipPageInputBlurRef.current = true;
                commitPageInput();
                event.currentTarget.blur();
              }
              if (event.key === 'Escape') {
                skipPageInputBlurRef.current = true;
                setPageInput(String(currentPageRef.current));
                event.currentTarget.blur();
              }
            }}
            className="h-10 w-14 rounded-full border border-violet-100 bg-white text-center font-black"
          />
          <span className="text-slate-500">/ {numPages || '…'}</span>
        </label>
        <button
          type="button"
          aria-label="Next page"
          disabled={!numPages || currentPage >= numPages}
          onClick={() => stepPage(1)}
          className="h-10 w-10 rounded-full bg-violet-50 disabled:opacity-35"
        >
          ›
        </button>
        <span className="mx-1 hidden h-6 w-px bg-violet-100 sm:block" aria-hidden="true" />
        <button
          type="button"
          aria-label="Zoom out"
          disabled={zoom <= 0.6}
          onClick={() => changeZoom(zoom - 0.2)}
          className="h-10 w-10 rounded-full bg-violet-50 disabled:opacity-35"
        >
          −
        </button>
        <button
          type="button"
          aria-label="Fit page width"
          onClick={() => changeZoom(1)}
          className="h-10 min-w-14 rounded-full bg-violet-50 px-2"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= 2.5}
          onClick={() => changeZoom(zoom + 0.2)}
          className="h-10 w-10 rounded-full bg-violet-50 disabled:opacity-35"
        >
          +
        </button>
        {onDownload && (
          <button
            type="button"
            onClick={onDownload}
            className="h-10 rounded-full bg-violet-700 px-4 font-black text-white"
          >
            {downloadLabel}
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        tabIndex={0}
        role="document"
        aria-label={`PDF preview: ${title}`}
        onScroll={handleScroll}
        onWheel={() => { intendedPageRef.current = null; }}
        onTouchStart={() => { intendedPageRef.current = null; }}
        onKeyDown={(event) => {
          const target = event.target;
          if (target instanceof HTMLElement
            && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
              || target.tagName === 'SELECT' || target.isContentEditable)) return;
          if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); stepPage(1); }
          if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); stepPage(-1); }
        }}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain px-3 py-3 [-webkit-overflow-scrolling:touch]"
      >
        {status === 'loading' && (
          <div role="status" aria-live="polite" className="mx-auto max-w-xl rounded-3xl bg-white p-5 shadow-soft sm:p-8">
            <div className="animate-pulse">
              <div className="h-5 w-2/3 rounded-full bg-violet-100" />
              <div className="mt-3 h-4 w-1/3 rounded-full bg-violet-50" />
              <div className="mt-8 space-y-3">
                {[92, 100, 96, 88, 100, 94, 72].map((width, index) => (
                  <div key={index} className="h-3 rounded-full bg-slate-100" style={{ width: `${width}%` }} />
                ))}
              </div>
            </div>
            <p className="mt-10 text-center font-extrabold text-violet-800">
              Opening inside StudyHub{progress !== null ? `… ${progress}%` : '…'}
            </p>
            <p className="mt-1 text-center text-sm font-semibold text-slate-500">
              Large PDFs can take a few seconds on slow internet.
            </p>
          </div>
        )}

        {status === 'ready' && !firstPageReady && (
          <p role="status" className="pb-2 text-center text-sm font-extrabold text-violet-800">
            Preparing first page…
          </p>
        )}

        {status === 'ready' && pageSizes.map((size, index) => {
          const pageNumber = index + 1;
          return (
            <div
              key={pageNumber}
              data-page={pageNumber}
              ref={(el) => {
                if (el) pageRefs.current.set(pageNumber, el);
                else pageRefs.current.delete(pageNumber);
              }}
              className="mx-auto mb-3 scroll-mt-3 overflow-hidden rounded-lg bg-white shadow-soft"
              style={{
                width: pageCssWidth || '100%',
                maxWidth: zoom > 1 ? 'none' : '100%',
                aspectRatio: `${size.width} / ${size.height}`,
              }}
            >
              <canvas
                ref={(el) => {
                  if (el) canvasRefs.current.set(pageNumber, el);
                  else canvasRefs.current.delete(pageNumber);
                }}
                aria-label={`Page ${pageNumber} of ${numPages}`}
                className="block h-full w-full"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
