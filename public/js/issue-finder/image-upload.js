'use strict';

(function initIssueFinderImage(global) {
  const MAX_RAW_BYTES = 12 * 1024 * 1024;
  const MAX_DIMENSION = 1600;
  const $ = id => document.getElementById(id);

  let currentImage = null;
  let onError = () => {};

  function formatKb(bytes) {
    return bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type || '')) {
        reject(new Error('Please choose a valid PNG, JPG, WEBP, or GIF image.'));
        return;
      }
      if (file.size > MAX_RAW_BYTES) {
        reject(new Error('Image is larger than 12 MB. Please upload a smaller screenshot or photo.'));
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read the selected image file.'));
      reader.onload = () => {
        const rawDataUrl = String(reader.result || '');
        const img = new Image();
        img.onerror = () => reject(new Error('Browser could not decode this image file.'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          const needsResize = w > MAX_DIMENSION || h > MAX_DIMENSION;

          if (!needsResize && rawDataUrl.length < 900000) {
            resolve({
              dataUrl: rawDataUrl,
              name: file.name || 'pasted-screenshot.png',
              width: w,
              height: h,
              bytes: Math.round((rawDataUrl.length * 3) / 4)
            });
            return;
          }

          if (needsResize) {
            const ratio = Math.min(MAX_DIMENSION / w, MAX_DIMENSION / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
          resolve({
            dataUrl,
            name: file.name || 'pasted-screenshot.jpg',
            width: w,
            height: h,
            bytes: Math.round((dataUrl.length * 3) / 4)
          });
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  function renderPreview() {
    const drop = $('imageDropzone');
    const preview = $('imagePreviewRow');
    const thumb = $('imagePreviewThumb');
    const meta = $('imageMetaText');
    if (!drop || !preview) return;

    if (!currentImage) {
      drop.classList.remove('hidden');
      preview.classList.add('hidden');
      if (thumb) thumb.removeAttribute('src');
      if (meta) meta.textContent = '';
      return;
    }

    drop.classList.add('hidden');
    preview.classList.remove('hidden');
    if (thumb) thumb.src = currentImage.dataUrl;
    if (meta) {
      meta.textContent = `${currentImage.name} • ${currentImage.width}×${currentImage.height} • ${formatKb(currentImage.bytes)}`;
    }
  }

  async function handleFile(file) {
    onError('');
    try {
      currentImage = await compressImageFile(file);
      renderPreview();
    } catch (err) {
      onError(err.message || 'Could not process the image.');
    }
  }

  function clearImage() {
    currentImage = null;
    const input = $('imageFileInput');
    if (input) input.value = '';
    renderPreview();
  }

  function wireUploadEvents() {
    const input = $('imageFileInput');
    const drop = $('imageDropzone');
    const pickBtn = $('pickImageBtn');
    const clearBtn = $('clearImageBtn');

    pickBtn?.addEventListener('click', () => input?.click());
    clearBtn?.addEventListener('click', clearImage);

    input?.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
    });

    if (drop) {
      drop.addEventListener('click', e => {
        if (e.target.closest('button')) return;
        input?.click();
      });
      drop.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          input?.click();
        }
      });
      drop.addEventListener('dragover', e => {
        e.preventDefault();
        drop.classList.add('dragover');
      });
      drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
      drop.addEventListener('drop', e => {
        e.preventDefault();
        drop.classList.remove('dragover');
        const file = e.dataTransfer?.files?.[0];
        if (file) handleFile(file);
      });
    }

    document.addEventListener('paste', e => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find(i => i.type && i.type.startsWith('image/'));
      if (!imgItem) return;
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        handleFile(file);
      }
    });
  }

  wireUploadEvents();

  global.IssueFinderImage = {
    getImage: () => currentImage,
    clearImage,
    setErrorHandler: fn => { if (typeof fn === 'function') onError = fn; }
  };
})(window);
