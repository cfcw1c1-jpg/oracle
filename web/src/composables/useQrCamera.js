import { onBeforeUnmount, reactive } from 'vue';

// A camera that reads QR codes, for phones and computers: BarcodeDetector
// where the browser has it, jsQR otherwise. onCode gets each code's text,
// once per code until another is seen or SAME_CODE_PAUSE_MS has passed.
// The camera is let go while the page is hidden and restarted on return.

const SAME_CODE_PAUSE_MS = 4000;
const SCAN_EVERY_MS = 180;

export function useQrCamera(videoRef, onCode) {
  const camera = reactive({ state: 'off', error: '', facing: 'environment', canSwitch: false });
  let stream = null;
  let timer = null;
  let detector = null;
  let jsQR = null;
  let canvas = null;
  let last = { text: '', at: 0 };

  async function loadDecoder() {
    if (detector || jsQR) return;
    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) {
          detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          return;
        }
      } catch {
        // Fall back to jsQR.
      }
    }
    jsQR = (await import('jsqr')).default;
    canvas = document.createElement('canvas');
  }

  async function readFrame() {
    const element = videoRef.value;
    if (!element || element.readyState < 2 || !element.videoWidth) return null;
    if (detector) {
      const codes = await detector.detect(element).catch(() => []);
      return codes[0]?.rawValue ?? null;
    }
    const scale = Math.min(1, 640 / Math.max(element.videoWidth, element.videoHeight));
    canvas.width = Math.round(element.videoWidth * scale);
    canvas.height = Math.round(element.videoHeight * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(element, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  }

  async function loop() {
    if (camera.state !== 'on') return;
    try {
      const text = await readFrame();
      const now = Date.now();
      if (text && !(text === last.text && now - last.at < SAME_CODE_PAUSE_MS)) {
        last = { text, at: now };
        onCode(text);
      }
    } finally {
      if (camera.state === 'on') timer = setTimeout(loop, SCAN_EVERY_MS);
    }
  }

  async function start() {
    camera.error = '';
    if (!navigator.mediaDevices?.getUserMedia) {
      camera.state = 'error';
      camera.error = 'This browser cannot use the camera. Open this page in Chrome or Safari, or type the Member ID instead.';
      return;
    }
    camera.state = 'starting';
    try {
      await loadDecoder();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: camera.facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      videoRef.value.srcObject = stream;
      await videoRef.value.play();
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      camera.canSwitch = devices.filter((device) => device.kind === 'videoinput').length > 1;
      camera.state = 'on';
      loop();
    } catch (error) {
      stop();
      camera.state = 'error';
      camera.error = error?.name === 'NotAllowedError'
        ? 'Camera access was blocked. Allow the camera for this site in your browser settings, then try again.'
        : error?.name === 'NotFoundError'
          ? 'No camera was found on this device. Type the Member ID instead.'
          : 'The camera could not start. Close other apps using it and try again, or type the Member ID instead.';
    }
  }

  function stop() {
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (videoRef.value) videoRef.value.srcObject = null;
    if (camera.state === 'on' || camera.state === 'starting') camera.state = 'off';
  }

  async function switchCamera() {
    camera.facing = camera.facing === 'environment' ? 'user' : 'environment';
    stop();
    await start();
  }

  function onVisibility() {
    if (document.hidden && camera.state === 'on') {
      stop();
      camera.state = 'paused';
    } else if (!document.hidden && camera.state === 'paused') {
      start();
    }
  }
  document.addEventListener('visibilitychange', onVisibility);
  onBeforeUnmount(() => {
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
  });

  return { camera, start, stop, switchCamera };
}
