window.ChatQueue = (() => {
  function esc(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || ''))));
  }

  function createController({ runTask, queueBarEl, stopBtnEl, onStateChange } = {}) {
    const pending = [];
    let isRunning = false;
    let activeController = null;

    function notifyState() {
      if (stopBtnEl) {
        stopBtnEl.classList.toggle('hidden', !isRunning);
      }
      renderQueueBar();
      if (typeof onStateChange === 'function') {
        onStateChange({ isRunning, pendingCount: pending.length });
      }
    }

    function renderQueueBar() {
      if (!queueBarEl) return;
      if (pending.length === 0) {
        queueBarEl.classList.add('hidden');
        queueBarEl.innerHTML = '';
        return;
      }

      const chipsHtml = pending
        .map((item, idx) => {
          const full = String(item.question || '');
          const short = full.length > 56 ? full.slice(0, 55) + '…' : full;
          return `
            <span class="cq-chip" title="${esc(full)}">
              <span class="cq-num">#${idx + 1}</span>
              <span class="cq-text">${esc(short)}</span>
              <button type="button" class="cq-remove" data-cq-idx="${idx}" title="Remove from queue" aria-label="Remove queued question">×</button>
            </span>
          `;
        })
        .join('');

      queueBarEl.classList.remove('hidden');
      queueBarEl.innerHTML = `
        <div class="cq-header">
          <span class="cq-title">⏳ Queued (${pending.length}) — will send automatically in order</span>
          <button type="button" class="cq-clear-btn" data-cq-clear="1">Clear Queue</button>
        </div>
        <div class="cq-chips">${chipsHtml}</div>
      `;

      queueBarEl.querySelectorAll('[data-cq-idx]').forEach(btn => {
        btn.addEventListener('click', () => {
          const i = Number(btn.dataset.cqIdx);
          if (i >= 0 && i < pending.length) {
            pending.splice(i, 1);
            notifyState();
          }
        });
      });

      const clearBtn = queueBarEl.querySelector('[data-cq-clear]');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          pending.length = 0;
          notifyState();
        });
      }
    }

    async function drain() {
      if (isRunning) return;
      isRunning = true;

      while (pending.length > 0) {
        const nextItem = pending.shift();
        activeController = new AbortController();
        notifyState();

        try {
          await runTask(nextItem, activeController.signal);
        } catch (err) {
          if (!isAbortError(err)) {
            console.warn('[ChatQueue] Unhandled task error:', err);
          }
        } finally {
          activeController = null;
        }
      }

      isRunning = false;
      notifyState();
    }

    function enqueue(item) {
      if (!item || !String(item.question || '').trim()) return;
      pending.push(item);
      notifyState();
      if (!isRunning) {
        drain();
      }
    }

    function stopCurrent() {
      if (activeController) {
        activeController.abort();
      }
    }

    function stopAll() {
      pending.length = 0;
      if (activeController) {
        activeController.abort();
      }
      notifyState();
    }

    if (stopBtnEl) {
      stopBtnEl.addEventListener('click', () => stopCurrent());
    }

    return {
      enqueue,
      stopCurrent,
      stopAll,
      isBusy: () => isRunning,
      getPendingCount: () => pending.length
    };
  }

  return {
    createController,
    isAbortError
  };
})();
