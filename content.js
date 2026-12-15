let targetCrop = { x: 0, y: 0, size: 300 };
let currentCrop = { x: 0, y: 0, size: 300 };

// --- TEMPORAL FILTERING CONFIGURATION ---
// Lower = smoother, heavier momentum. Higher = snappier response.
const POSITION_SMOOTHING = 0.035; // Position LERP factor (was 0.08)
const SIZE_SMOOTHING = 0.02;     // Size/Zoom LERP factor (even slower for smooth zoom)

// Minimum movement required (in pixels) before updating the detection target.
// Eliminates high-frequency micro-jitter while sitting still.
const DEADBAND_PIXELS = 4;

const DETECTION_INTERVAL_MS = 500; // 2 FPS face detection loop
const ZOOM_PADDING = 1.4;

let overlayCanvas = null;
let overlayCtx = null;
let mpFaceDetector = null;

let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;

function createOverlay() {
  if (document.getElementById('meet-eye-contact-overlay')) return;

  const container = document.createElement('div');
  container.id = 'meet-eye-contact-overlay';

  overlayCanvas = document.createElement('canvas');
  overlayCanvas.id = 'meet-eye-contact-canvas';
  overlayCanvas.width = 300;
  overlayCanvas.height = 300;
  overlayCtx = overlayCanvas.getContext('2d');

  container.appendChild(overlayCanvas);
  document.body.appendChild(container);

  makeDraggable(container);
}

function makeDraggable(element) {
  element.addEventListener('mousedown', (e) => {
    isDragging = true;
    const rect = element.getBoundingClientRect();

    dragStartX = e.clientX - rect.left;
    dragStartY = e.clientY - rect.top;

    element.style.transform = 'none';
    element.style.left = `${rect.left}px`;
    element.style.top = `${rect.top}px`;
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;

    let newX = e.clientX - dragStartX;
    let newY = e.clientY - dragStartY;

    const maxX = window.innerWidth - element.offsetWidth;
    const maxY = window.innerHeight - element.offsetHeight;

    const minY = -element.offsetHeight/2;

    newX = Math.max(0, Math.min(newX, maxX));
    newY = Math.max(minY, Math.min(newY, maxY));

    element.style.left = `${newX}px`;
    element.style.top = `${newY}px`;
  });

  window.addEventListener('mouseup', () => {
    isDragging = false;
  });
}

function getTargetVideoElement() {
  const videos = Array.from(document.querySelectorAll('video')).filter(
    (v) => v.readyState >= 2 && v.videoWidth > 0 && v.srcObject
  );

  if (videos.length === 0) return null;

  const speakingContainer = document.querySelector('[data-is-speaking="true"]');
  if (speakingContainer) {
    const speakerVideo = speakingContainer.querySelector('video');
    if (speakerVideo && speakerVideo.readyState >= 2) return speakerVideo;
  }

  return videos[0];
}

async function runFaceDetection() {
  const targetVideo = getTargetVideoElement();

  if (targetVideo && targetVideo.readyState >= 2 && mpFaceDetector) {
    const vw = targetVideo.videoWidth;
    const vh = targetVideo.videoHeight;

    try {
      const detections = mpFaceDetector.detect(targetVideo).detections;

      if (detections.length > 0) {
        const box = detections[0].boundingBox;

        let newSize = Math.max(box.width, box.height) * ZOOM_PADDING;
        newSize = Math.min(newSize, vw, vh);

        const centerX = box.originX + box.width / 2;
        const centerY = box.originY + box.height * 0.45;

        const newX = Math.max(0, Math.min(vw - newSize, centerX - newSize / 2));
        const newY = Math.max(0, Math.min(vh - newSize, centerY - newSize / 2));

        // Deadband filter: Only shift target if face moved beyond noise threshold
        const deltaX = Math.abs(newX - targetCrop.x);
        const deltaY = Math.abs(newY - targetCrop.y);
        const deltaSize = Math.abs(newSize - targetCrop.size);

        if (deltaX > DEADBAND_PIXELS || deltaY > DEADBAND_PIXELS || deltaSize > DEADBAND_PIXELS) {
          targetCrop = { x: newX, y: newY, size: newSize };
        }
      }
    } catch (e) {
      // Ignore transient frame errors
    }
  }

  setTimeout(runFaceDetection, DETECTION_INTERVAL_MS);
}

function lerp(start, end, factor) {
  return start + (end - start) * factor;
}

function renderFrame() {
  const targetVideo = getTargetVideoElement();

  if (!overlayCanvas) {
    createOverlay();
  }

  if (targetVideo && targetVideo.readyState >= 2 && overlayCtx) {
    // 1. Smooth position interpolation (X and Y)
    currentCrop.x = lerp(currentCrop.x, targetCrop.x, POSITION_SMOOTHING);
    currentCrop.y = lerp(currentCrop.y, targetCrop.y, POSITION_SMOOTHING);

    // 2. Ultra-smooth size/zoom interpolation
    currentCrop.size = lerp(currentCrop.size, targetCrop.size, SIZE_SMOOTHING);

    // Render frame
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    overlayCtx.drawImage(
      targetVideo,
      currentCrop.x,
      currentCrop.y,
      currentCrop.size,
      currentCrop.size,
      0,
      0,
      overlayCanvas.width,
      overlayCanvas.height
    );
  }

  requestAnimationFrame(renderFrame);
}

async function initMediaPipe() {
  try {
    const { FilesetResolver, FaceDetector } = window.Vision || {};

    if (!FilesetResolver || !FaceDetector) {
      throw new Error('MediaPipe Vision bundle is not loaded on window.Vision');
    }

    const wasmPath = chrome.runtime.getURL('lib/wasm');
    const vision = await FilesetResolver.forVisionTasks(wasmPath);
    const modelUrl = chrome.runtime.getURL('lib/blaze_face_short_range.tflite');

    mpFaceDetector = await FaceDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: modelUrl,
        delegate: 'GPU'
      },
      runningMode: 'IMAGE',
      minDetectionConfidence: 0.5
    });

    console.log('[EyeContact] MediaPipe initialized with smooth temporal filter.');
  } catch (err) {
    console.error('[EyeContact] Failed to initialize MediaPipe:', err);
  }
}

// Execution
initMediaPipe().then(() => {
  runFaceDetection();
});
requestAnimationFrame(renderFrame);