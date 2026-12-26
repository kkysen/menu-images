import { element, icon } from "./dom";
import { deleteMenu, type PastMenu, pastMenus } from "./pastMenus";

const section = element("past");
const list = element("past-list");
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

let thumbnails: string[] = [];
let latest = 0;
let openMenu: (menu: PastMenu) => void = () => {};

function describe({ savedAt, dishes }: PastMenu): string {
  const count = dishes && `${dishes.count} ${dishes.count === 1 ? "dish" : "dishes"}`;
  return [count, dateFormat.format(savedAt)].filter(Boolean).join(" · ");
}

function createRow(menu: PastMenu): HTMLLIElement {
  const names = menu.dishes?.names.join(", ") || "Menu photo";
  const row = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "past-menu";
  const image = document.createElement("img");
  image.alt = "";
  image.src = URL.createObjectURL(new Blob([menu.thumbnail], { type: "image/jpeg" }));
  thumbnails.push(image.src);
  const label = document.createElement("span");
  label.dir = "auto";
  label.textContent = names;
  const caption = document.createElement("small");
  caption.textContent = describe(menu);
  button.append(image, label, caption);
  button.addEventListener("click", () => openMenu(menu));
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "icon-button";
  remove.setAttribute("aria-label", `Delete the menu with ${names}`);
  remove.append(icon("trash"));
  remove.addEventListener("click", () => {
    if (confirm("Delete this menu and its photo from the app?")) {
      void deleteMenu(menu.id).catch(console.warn).then(showHistory);
    }
  });
  row.append(button, remove);
  return row;
}

/** Shows the menus scanned before on the home screen, if there are any. */
export async function showHistory() {
  const id = ++latest;
  // Storage can be blocked, as in some private windows.
  const menus = await pastMenus().catch(() => []);
  if (id !== latest) {
    return;
  }
  thumbnails.forEach((url) => URL.revokeObjectURL(url));
  thumbnails = [];
  list.replaceChildren(...menus.map(createRow));
  section.hidden = !menus.length;
}

export function setupHistory(onOpen: (menu: PastMenu) => void) {
  openMenu = onOpen;
  void showHistory();
}
