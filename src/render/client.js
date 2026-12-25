/**
 * Talks to the render worker. Only one render is ever in flight; while it runs,
 * newer requests replace each other, so typing in a huge file never builds a queue.
 */
const TIMEOUT = 20000;

export function createRenderClient(onResult) {
  let worker = null;
  let busy = null;
  let queued = null;
  let nextId = 0;
  let timer = 0;

  function start() {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (!busy || data.id !== busy.id) return;
      const { request } = busy;
      if (queued) {
        release();
        // Still show it: a slightly old preview beats a frozen one.
        onResult(data, request);
        send();
        return;
      }
      if (data.final) release();
      else clearTimeout(timer);
      onResult(data, request);
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      crash(event.message || 'The preview could not start.');
    };
  }

  function release() {
    clearTimeout(timer);
    busy = null;
  }

  function crash(error) {
    worker?.terminate();
    worker = null;
    const request = busy?.request;
    release();
    onResult({ error, final: true }, request);
    if (queued) send();
  }

  function send() {
    if (!queued) return;
    if (!worker) start();
    busy = { id: ++nextId, request: queued };
    queued = null;
    timer = setTimeout(() => crash('This document took too long to render, so the preview was stopped.'), TIMEOUT);
    worker.postMessage({ id: busy.id, kind: busy.request.kind, source: busy.request.source, repo: busy.request.repo });
  }

  return {
    render(request) {
      queued = request;
      if (!busy) send();
    },
  };
}
