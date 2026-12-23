/** How far a finger can move and still be a tap. */
const TAP_DISTANCE = 6;

/**
 * Lets `sheet`, at the bottom of the screen, be dragged up and down by its `handle`,
 * or lowered and raised by tapping it. Returns a function to raise it again.
 */
export function makeDraggable(sheet: HTMLElement, handle: HTMLButtonElement): () => void {
  let drag: { startY: number; startHeight: number; moved: boolean } | undefined;

  function setLowered(lowered: boolean) {
    sheet.style.height = "";
    sheet.classList.toggle("lowered", lowered);
    handle.setAttribute("aria-expanded", String(!lowered));
  }

  handle.addEventListener("pointerdown", (event) => {
    drag = { startY: event.clientY, startHeight: sheet.offsetHeight, moved: false };
    handle.setPointerCapture(event.pointerId);
  });

  handle.addEventListener("pointermove", (event) => {
    if (!drag) {
      return;
    }
    const up = drag.startY - event.clientY;
    if (!drag.moved && Math.abs(up) <= TAP_DISTANCE) {
      return;
    }
    drag.moved = true;
    sheet.classList.remove("lowered");
    // `style.css` limits how tall it can be.
    sheet.style.height = `${Math.max(handle.offsetHeight, drag.startHeight + up)}px`;
  });

  function endDrag() {
    if (drag?.moved) {
      // Too low to show even one dish, so it's meant to be out of the way.
      const lowered = sheet.offsetHeight < 2 * handle.offsetHeight;
      if (lowered) {
        setLowered(true);
      } else {
        handle.setAttribute("aria-expanded", "true");
      }
    }
    drag = undefined;
  }

  function toggle() {
    setLowered(!sheet.classList.contains("lowered"));
  }

  handle.addEventListener("pointerup", () => {
    const tapped = drag && !drag.moved;
    endDrag();
    if (tapped) {
      toggle();
    }
  });
  handle.addEventListener("pointercancel", endDrag);
  // Otherwise the tap's click goes to whatever is under the finger once the sheet has moved, like a dish.
  handle.addEventListener("touchend", (event) => event.preventDefault());

  // Only from the keyboard or a screen reader: a tap soon after a drag doesn't always make a click.
  handle.addEventListener("click", (event) => {
    if (event.detail === 0) {
      toggle();
    }
  });

  return () => setLowered(false);
}
