/** Good enough to read small print again, at a few MB for the biggest photos. */
const QUALITY = 0.9;
const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_HEIGHT = 240;

export function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the photo"))),
      "image/jpeg",
      QUALITY,
    );
  });
}

/** A small copy of the middle of a photo. */
export function toThumbnail(photo: HTMLCanvasElement): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = THUMBNAIL_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) {
    return Promise.reject(new Error("Canvas has no 2D context"));
  }
  const scale = Math.max(canvas.width / photo.width, canvas.height / photo.height);
  const [width, height] = [photo.width * scale, photo.height * scale];
  context.imageSmoothingQuality = "high";
  context.drawImage(photo, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  return toJpeg(canvas);
}

/** Every browser on iPhones and iPads is Safari inside, and iPads say that they're Macs. */
function isAppleMobile(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

function fileName(): string {
  const now = new Date();
  const parts = [
    now.getFullYear(),
    now.getMonth() + 1,
    now.getDate(),
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
  ];
  return `menu-${parts.map((part) => String(part).padStart(2, "0")).join("-")}.jpg`;
}

/**
 * Saves a photo outside of the app.
 * Only the share sheet can add it to Photos on an iPhone.
 * Android's usually can't save a photo, but its gallery shows downloads.
 */
export async function savePhoto(photo: Blob) {
  const file = new File([photo], fileName(), { type: photo.type });
  if (isAppleMobile() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return; // The share sheet was closed.
      }
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
