const pdfjsLib = await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.min.mjs');
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.4.168/pdf.worker.min.mjs';

const { PDFDocument, rgb, StandardFonts } = PDFLib;

// State
let pdfDoc = null;           // pdf.js document (for rendering)
let pdfBytes = null;         // Raw PDF bytes (for pdf-lib editing)
let currentPage = 1;
let totalPages = 0;
let scale = 1.5;
let edits = {};              // { pageNum: [{ index, original, newText, fontSize, color }] }
let currentEditInfo = null;

// DOM elements
const fileInput = document.getElementById('file-input');
const btnUpload = document.getElementById('btn-upload');
const btnPrev = document.getElementById('btn-prev');
const btnNext = document.getElementById('btn-next');
const btnZoomIn = document.getElementById('btn-zoom-in');
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnSave = document.getElementById('btn-save');
const pageInfo = document.getElementById('page-info');
const zoomLevel = document.getElementById('zoom-level');
const pageControls = document.getElementById('page-controls');
const zoomControls = document.getElementById('zoom-controls');
const dropZone = document.getElementById('drop-zone');
const editorContainer = document.getElementById('editor-container');
const pdfCanvas = document.getElementById('pdf-canvas');
const textLayer = document.getElementById('text-layer');
const editModal = document.getElementById('edit-modal');
const editOriginal = document.getElementById('edit-original');
const editInput = document.getElementById('edit-input');
const editFontSize = document.getElementById('edit-font-size');
const editColor = document.getElementById('edit-color');
const btnCancelEdit = document.getElementById('btn-cancel-edit');
const btnApplyEdit = document.getElementById('btn-apply-edit');

// Toast helper
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

// Load PDF
async function loadPDF(arrayBuffer) {
  pdfBytes = new Uint8Array(arrayBuffer);
  pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice() }).promise;
  totalPages = pdfDoc.numPages;
  currentPage = 1;
  edits = {};

  dropZone.style.display = 'none';
  editorContainer.style.display = 'flex';
  pageControls.style.display = 'flex';
  zoomControls.style.display = 'flex';
  btnSave.style.display = 'inline-block';

  await renderPage();
  showToast(`Loaded PDF with ${totalPages} page${totalPages > 1 ? 's' : ''}`);
}

// Render current page
async function renderPage() {
  const page = await pdfDoc.getPage(currentPage);
  const viewport = page.getViewport({ scale });
  const ctx = pdfCanvas.getContext('2d');

  pdfCanvas.width = viewport.width;
  pdfCanvas.height = viewport.height;

  await page.render({ canvasContext: ctx, viewport }).promise;

  // Build interactive text layer
  const textContent = await page.getTextContent();
  textLayer.innerHTML = '';
  textLayer.style.width = viewport.width + 'px';
  textLayer.style.height = viewport.height + 'px';

  const pageEdits = edits[currentPage] || [];

  textContent.items.forEach((item, index) => {
    if (!item.str || !item.str.trim()) return;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const [a, b, c, d, e, f] = tx;
    const fontSize = Math.sqrt(a * a + b * b);
    const angle = Math.atan2(b, a);

    const div = document.createElement('div');
    div.className = 'text-item';
    div.dataset.index = index;

    // Check if this item has been edited
    const edit = pageEdits.find(ed => ed.index === index);
    if (edit) {
      div.classList.add('edited');
      div.textContent = edit.newText;
    } else {
      div.textContent = item.str;
    }

    div.style.left = e + 'px';
    div.style.top = (f - fontSize) + 'px';
    div.style.fontSize = fontSize + 'px';
    div.style.fontFamily = item.fontName ? item.fontName.replace(/[^a-zA-Z]/g, '') : 'sans-serif';
    div.style.color = 'transparent';

    if (Math.abs(angle) > 0.01) {
      div.style.transform = `rotate(${angle}rad)`;
      div.style.transformOrigin = '0 100%';
    }

    // Approximate width from pdf.js
    if (item.width) {
      div.style.width = (item.width * scale) + 'px';
    }
    div.style.height = fontSize + 'px';

    div.addEventListener('click', () => openEditModal(index, item, fontSize));
    textLayer.appendChild(div);
  });

  updateControls();
}

function updateControls() {
  pageInfo.textContent = `Page ${currentPage} / ${totalPages}`;
  btnPrev.disabled = currentPage <= 1;
  btnNext.disabled = currentPage >= totalPages;
  zoomLevel.textContent = Math.round(scale * 100) + '%';
}

// Edit modal
function openEditModal(index, item, displayFontSize) {
  const pageEdits = edits[currentPage] || [];
  const existing = pageEdits.find(ed => ed.index === index);

  currentEditInfo = { index, item };
  editOriginal.textContent = item.str;
  editInput.value = existing ? existing.newText : item.str;

  // Estimate the actual font size (unscaled)
  const actualFontSize = displayFontSize / scale;
  editFontSize.value = Math.round(actualFontSize * 10) / 10;
  editColor.value = existing ? existing.color : '#000000';

  editModal.style.display = 'flex';
  editInput.focus();
  editInput.select();
}

function closeEditModal() {
  editModal.style.display = 'none';
  currentEditInfo = null;
}

function applyEdit() {
  if (!currentEditInfo) return;

  const { index, item } = currentEditInfo;
  const newText = editInput.value;
  const fontSize = parseFloat(editFontSize.value);
  const color = editColor.value;

  if (!edits[currentPage]) edits[currentPage] = [];

  // Remove previous edit for this index if exists
  edits[currentPage] = edits[currentPage].filter(e => e.index !== index);

  // Only store edit if text actually changed
  if (newText !== item.str || color !== '#000000') {
    edits[currentPage].push({
      index,
      original: item.str,
      newText,
      fontSize,
      color,
      // Store original item transform for positioning
      transform: item.transform,
      width: item.width,
      height: item.height,
    });
  }

  closeEditModal();
  renderPage();
  showToast('Text updated');
}

// Save the modified PDF using pdf-lib
async function savePDF() {
  if (!pdfBytes) return;

  try {
    const pdfLibDoc = await PDFDocument.load(pdfBytes);
    const font = await pdfLibDoc.embedFont(StandardFonts.Helvetica);
    const pages = pdfLibDoc.getPages();

    for (const [pageNumStr, pageEdits] of Object.entries(edits)) {
      const pageIndex = parseInt(pageNumStr) - 1;
      if (pageIndex < 0 || pageIndex >= pages.length) continue;

      const page = pages[pageIndex];
      const { height } = page.getSize();

      // Get the original text content for this page to find positions
      const pdfJsPage = await pdfDoc.getPage(parseInt(pageNumStr));
      const textContent = await pdfJsPage.getTextContent();

      for (const edit of pageEdits) {
        const item = textContent.items[edit.index];
        if (!item) continue;

        // item.transform = [scaleX, skewY, skewX, scaleY, translateX, translateY]
        const [sx, , , sy, tx, ty] = item.transform;
        const itemFontSize = Math.abs(sy);

        // White-out original text by drawing a filled rectangle
        const textWidth = item.width || (edit.original.length * itemFontSize * 0.5);
        const textHeight = itemFontSize * 1.3;

        page.drawRectangle({
          x: tx - 1,
          y: ty - itemFontSize * 0.25,
          width: textWidth + 2,
          height: textHeight,
          color: rgb(1, 1, 1),
          borderWidth: 0,
        });

        // Draw new text
        const hexColor = edit.color || '#000000';
        const r = parseInt(hexColor.slice(1, 3), 16) / 255;
        const g = parseInt(hexColor.slice(3, 5), 16) / 255;
        const b = parseInt(hexColor.slice(5, 7), 16) / 255;

        page.drawText(edit.newText, {
          x: tx,
          y: ty,
          size: edit.fontSize || itemFontSize,
          font,
          color: rgb(r, g, b),
        });
      }
    }

    const modifiedBytes = await pdfLibDoc.save();
    const blob = new Blob([modifiedBytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'edited.pdf';
    a.click();

    URL.revokeObjectURL(url);
    showToast('PDF saved successfully!');
  } catch (err) {
    console.error('Save error:', err);
    showToast('Error saving PDF: ' + err.message);
  }
}

// Event listeners
btnUpload.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (file) {
    const buffer = await file.arrayBuffer();
    await loadPDF(buffer);
  }
});

btnPrev.addEventListener('click', () => {
  if (currentPage > 1) {
    currentPage--;
    renderPage();
  }
});

btnNext.addEventListener('click', () => {
  if (currentPage < totalPages) {
    currentPage++;
    renderPage();
  }
});

btnZoomIn.addEventListener('click', () => {
  scale = Math.min(scale + 0.25, 4);
  renderPage();
});

btnZoomOut.addEventListener('click', () => {
  scale = Math.max(scale - 0.25, 0.5);
  renderPage();
});

btnSave.addEventListener('click', savePDF);

btnCancelEdit.addEventListener('click', closeEditModal);
btnApplyEdit.addEventListener('click', applyEdit);

document.querySelector('.modal-backdrop')?.addEventListener('click', closeEditModal);

editInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    applyEdit();
  }
  if (e.key === 'Escape') closeEditModal();
});

// Drag and drop
dropZone.addEventListener('click', () => fileInput.click());

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('drag-over');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('drag-over');
});

dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file && file.type === 'application/pdf') {
    const buffer = await file.arrayBuffer();
    await loadPDF(buffer);
  } else {
    showToast('Please drop a PDF file');
  }
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (editModal.style.display === 'flex') return;
  if (e.key === 'ArrowLeft') { btnPrev.click(); }
  if (e.key === 'ArrowRight') { btnNext.click(); }
  if (e.key === '+' || e.key === '=') { btnZoomIn.click(); }
  if (e.key === '-') { btnZoomOut.click(); }
});
