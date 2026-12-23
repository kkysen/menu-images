/**
 * Camera features Chrome on Android has but TypeScript's DOM types don't:
 * focus modes, and `ImageCapture` for taking a full-resolution photo.
 */
type FocusCapabilities = MediaTrackCapabilities & {
  focusMode?: string[];
  /** In meters. */
  focusDistance?: { min: number; max: number };
};
type FocusConstraints = MediaTrackConstraintSet & { focusMode?: string };
type FocusSettings = MediaTrackSettings & { focusMode?: string };
type ImageCaptureConstructor = new (track: MediaStreamTrack) => {
  takePhoto(): Promise<Blob>;
};

/** Asks for the sharpest video the camera has, so small text is still readable. */
const RESOLUTION = { width: { ideal: 3840 }, height: { ideal: 2160 } };

/**
 * Opens the phone's main back camera.
 * Asking for just the back camera often gets a phone's ultrawide instead,
 * which on many phones (e.g. Samsung's) has fixed focus, so it's blurry up close.
 */
export async function openCamera(): Promise<MediaStream> {
  const backCamera = { facingMode: "environment" };
  // Once the camera's been allowed, labels are readable before opening any camera,
  // so the main one can be opened directly, without closing and reopening a camera,
  // which Android can be slow to let go of.
  let main = await findMainBackCamera();
  if (main) {
    const stream = await tryGetVideo({ deviceId: { exact: main.deviceId } });
    if (stream) {
      return await withAutofocus(stream);
    }
  }
  let stream = await getVideo(backCamera);
  main ??= await findMainBackCamera();
  const [track] = stream.getVideoTracks();
  if (main && track && track.getSettings().deviceId !== main.deviceId) {
    stopStream(stream);
    // A blurry camera beats none at all.
    stream =
      (await tryGetVideo({ deviceId: { exact: main.deviceId } })) ?? (await getVideo(backCamera));
  }
  return await withAutofocus(stream);
}

async function withAutofocus(stream: MediaStream): Promise<MediaStream> {
  const [track] = stream.getVideoTracks();
  if (track) {
    await enableAutofocus(track);
  }
  return stream;
}

async function tryGetVideo(video: MediaTrackConstraints): Promise<MediaStream | undefined> {
  try {
    return await getVideo(video);
  } catch (error) {
    console.warn("Could not open the camera", video, error);
    return undefined;
  }
}

/**
 * Opens a camera, retrying while Android may still be letting go of a camera just closed,
 * and finally without asking for a resolution, in case the camera can't do that one.
 */
async function getVideo(video: MediaTrackConstraints): Promise<MediaStream> {
  const attempts = [
    { delay: 0, video: { ...video, ...RESOLUTION } },
    { delay: 500, video: { ...video, ...RESOLUTION } },
    { delay: 1500, video },
  ];
  let lastError: unknown;
  for (const attempt of attempts) {
    await new Promise((resolve) => setTimeout(resolve, attempt.delay));
    try {
      return await navigator.mediaDevices.getUserMedia({ video: attempt.video, audio: false });
    } catch (error) {
      // Being denied permission or having no camera won't change by retrying.
      if (!(error instanceof DOMException) || error.name !== "NotReadableError") {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError;
}

export function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

/**
 * Chrome on Android labels cameras like `camera 0, facing back`, or `camera2 0, facing back` in older versions,
 * and the main back camera has the lowest number.
 * Elsewhere (e.g. iPhones), labels differ, so leave the choice to `facingMode`.
 */
async function findMainBackCamera(): Promise<MediaDeviceInfo | undefined> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  let best: { device: MediaDeviceInfo; number: number } | undefined;
  for (const device of devices) {
    const match = /^camera2? (\d+), facing back$/.exec(device.label);
    if (device.kind !== "videoinput" || !match) {
      continue;
    }
    const number = Number(match[1]);
    if (!best || number < best.number) {
      best = { device, number };
    }
  }
  return best?.device;
}

/** Describes the open camera, e.g. `camera 0, facing back · 2160×3840 · focus continuous from 15 cm`. */
export function describeCamera(stream: MediaStream): string {
  const [track] = stream.getVideoTracks();
  if (!track) {
    return "no camera";
  }
  const settings: FocusSettings = track.getSettings();
  return [
    track.label || "camera",
    `${settings.width}×${settings.height}`,
    `focus ${settings.focusMode ?? "unknown"}${describeClosestFocus(track)}`,
  ].join(" · ");
}

/**
 * How close the lens can focus, if known.
 * Chrome says the focus is `continuous` even for a lens that can't focus at all, but its closest distance is then 0.
 */
function describeClosestFocus(track: MediaStreamTrack): string {
  const capabilities = track.getCapabilities?.() as FocusCapabilities | undefined;
  const closest = capabilities?.focusDistance?.min;
  if (closest === undefined) {
    return "";
  }
  return closest > 0 ? ` from ${Math.round(closest * 100)} cm` : " (fixed lens)";
}

async function enableAutofocus(track: MediaStreamTrack) {
  const capabilities = track.getCapabilities?.() as FocusCapabilities | undefined;
  if (!capabilities?.focusMode?.includes("continuous")) {
    return;
  }
  const focus: FocusConstraints = { focusMode: "continuous" };
  try {
    await track.applyConstraints({ advanced: [focus] });
  } catch (error) {
    console.warn("Could not turn on autofocus", error);
  }
}

/** Something to draw, and its size. */
export type Picture = { source: ImageBitmap | HTMLVideoElement; width: number; height: number };

/**
 * Takes a picture at least `minSize` pixels on its longest side, if possible.
 * It's the current frame of the video if that's big enough, since it's instant.
 * Otherwise, it's a full-resolution photo where the browser can take one (Chrome on Android),
 * which is slow, since Chrome restarts the camera for it.
 */
export async function takePicture(
  stream: MediaStream,
  video: HTMLVideoElement,
  minSize: number,
): Promise<Picture> {
  const ImageCapture = (window as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;
  const [track] = stream.getVideoTracks();
  const bigEnough = Math.max(video.videoWidth, video.videoHeight) >= minSize;
  if (!bigEnough && ImageCapture && track) {
    try {
      const source = await createImageBitmap(await new ImageCapture(track).takePhoto());
      return { source, width: source.width, height: source.height };
    } catch (error) {
      console.warn("Could not take a photo, so using a video frame instead", error);
    }
  }
  // Not copied into an `ImageBitmap` first, since that's an extra copy of a 4K frame.
  return { source: video, width: video.videoWidth, height: video.videoHeight };
}
