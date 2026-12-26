import { dishKey } from "./dishKey";
import type { DishInfo } from "./dishList";
import type { Dish } from "./dishes";
import { element, icon, pressed } from "./dom";
import { matchDishes, refineMatch } from "./images";
import type { Match } from "./matches";
import { photoCredit } from "./photoCatalog";
import { getPhoto } from "./photos";
import { favorites, type SavedDish, savedKey, toggleSaved } from "./savedDishes";
import { addPin, removePin, setPinPhoto } from "./viewer";

const VIEW_KEY = "view";
const list = element("dish-list");
const search = element<HTMLInputElement>("search");
const details = element<HTMLDialogElement>("details");
const detailImage = element<HTMLImageElement>("details-image");
const saveDetail = element<HTMLButtonElement>("save-detail");
const saved = element<HTMLDialogElement>("saved");
const savedList = element("saved-list");
const editor = element<HTMLDialogElement>("editor");
const nameInput = element<HTMLInputElement>("dish-name");
const cards: Card[] = [];
let savedCards: Card[] = [];
let current: Card | undefined;
let editing: Card | undefined;
let session = new AbortController();

/** The cards and the names on the menu that are on screen, whose photos load first. */
const onScreen = new WeakSet<Element>();
const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) {
      onScreen.add(target);
    } else {
      onScreen.delete(target);
    }
  }
});

type Card = {
  name: string;
  dish: Dish | undefined;
  info: DishInfo | undefined;
  row: HTMLLIElement;
  /** The dish's name on the menu photo. */
  words: HTMLElement | undefined;
  image: HTMLImageElement;
  heart: HTMLButtonElement;
  caption: HTMLElement;
  /** Cancels the photo that's loading, once a better one is found or the card is gone. */
  loading: AbortController | undefined;
};

function createCard(entry: Dish | SavedDish): Card {
  const dish = "line" in entry ? entry : undefined;
  const row = document.createElement("li");
  const button = document.createElement("button");
  button.className = "open-dish";
  button.type = "button";
  const media = document.createElement("span");
  media.className = "media";
  const image = document.createElement("img");
  image.alt = "";
  image.hidden = true;
  image.decoding = "async";
  media.append(icon("dish"), image);
  const label = document.createElement("span");
  label.className = "card-label";
  const name = document.createElement("span");
  name.textContent = entry.name;
  name.dir = "auto";
  const caption = document.createElement("small");
  label.append(name, caption);
  button.append(media, label);
  if (dish?.price) {
    const price = document.createElement("span");
    price.className = "price";
    price.textContent = dish.price;
    button.append(price);
  }
  const heart = document.createElement("button");
  heart.type = "button";
  heart.className = "icon-button favorite";
  heart.append(icon("heart"));
  heart.hidden = true;
  row.append(button, heart);

  const card: Card = {
    name: entry.name,
    dish,
    info: undefined,
    row,
    words: undefined,
    image,
    heart,
    caption,
    loading: undefined,
  };
  observer.observe(row);
  button.addEventListener("click", () => openDetails(card));
  heart.addEventListener("click", () => favorite(card));
  image.addEventListener("error", () => missingPhoto(card));
  if (dish) {
    row.className = "loading";
    card.words = addPin(dish, () => openDetails(card));
    if (card.words) {
      observer.observe(card.words);
    }
  } else if ("info" in entry) {
    showInfo(card, entry.info);
  }
  return card;
}

function isSaved({ name, info }: Card) {
  return !!info && favorites.has(savedKey(name, info));
}

function updateHeart(card: Card) {
  const active = isSaved(card);
  card.heart.hidden = !card.info;
  card.heart.setAttribute("aria-label", active ? `Unsave ${card.name}` : `Save ${card.name}`);
  pressed(card.heart, active);
  if (card === current) {
    saveDetail.disabled = !card.info;
    saveDetail.setAttribute("aria-label", active ? "Unsave dish" : "Save dish");
    pressed(saveDetail, active);
  }
}

function updateCount() {
  const count = element("saved-count");
  count.hidden = !favorites.size;
  count.textContent = String(favorites.size);
}

function favorite(card: Card) {
  if (!card.info) {
    return;
  }
  if (!toggleSaved(card.name, card.info)) {
    element("storage-warning").hidden = false;
  }
  updateCount();
  for (const item of [...cards, ...savedCards]) {
    updateHeart(item);
  }
  if (saved.open && !details.open) {
    showSaved();
  }
}

/** Call this when a card is taken off the page, so its photo doesn't hold up the others. */
function discard({ row, words, loading }: Card) {
  observer.unobserve(row);
  if (words) {
    observer.unobserve(words);
  }
  loading?.abort();
}

function showSaved() {
  savedCards.forEach(discard);
  savedCards = [...favorites.values()].reverse().map(createCard);
  savedList.replaceChildren(...savedCards.map(({ row }) => row));
  element("empty-saved").hidden = !!favorites.size;
  if (!saved.open) {
    saved.showModal();
  }
}

function missingPhoto(card: Card) {
  card.image.hidden = true;
  card.row.classList.add("missing");
  card.row.classList.remove("loading");
  if (card.dish) {
    setPinPhoto(card.dish, undefined);
  }
  if (card === current) {
    detailImage.hidden = true;
  }
}

/**
 * The open dish is the most urgent, then the cards on screen, then the menu on screen, then the rest.
 * Beside the cards, the whole menu is often on screen, and its photos are smaller.
 */
function photoPriority(card: Card): number {
  if (card === current) {
    return 3;
  }
  if (onScreen.has(card.row)) {
    return 2;
  }
  return card.words && onScreen.has(card.words) ? 1 : 0;
}

function showInfo(card: Card, info: DishInfo | undefined) {
  card.info = info;
  card.loading?.abort();
  card.loading = undefined;
  card.row.classList.remove("loading", "missing");
  card.caption.textContent = info?.similar
    ? `Similar to ${info.title}`
    : info
      ? ""
      : "No photo found";
  updateHeart(card);
  if (card === current) {
    fillDetails(card);
  }
  if (!info) {
    missingPhoto(card);
    return;
  }
  card.loading = new AbortController();
  const signal = AbortSignal.any([session.signal, card.loading.signal]);
  void getPhoto(info.imageUrl, signal, () => photoPriority(card)).then((available) => {
    if (signal.aborted || !card.row.isConnected) {
      return;
    }
    card.loading = undefined;
    if (!available) {
      missingPhoto(card);
      return;
    }
    card.image.src = info.imageUrl;
    card.image.hidden = false;
    if (card.dish) {
      setPinPhoto(card.dish, info.imageUrl);
    }
    if (card === current) {
      showDetailPhoto(card);
    }
  });
}

/** Replaces the cards of a dish's names in two languages with one that has both. */
function mergeCards(first: Card, second: Card): Card | undefined {
  if (!first.dish || !second.dish || !first.row.isConnected || !second.row.isConnected) {
    return undefined;
  }
  const { translation: _, ...dish } = first.dish;
  const price = dish.price ?? second.dish.price;
  // In the order they're read, even if the one on the right is slightly higher.
  const [a, b] = [first.dish.line, second.dish.line];
  const isBeside = Math.abs(a.box.top - b.box.top) < Math.max(a.size, b.size) / 2;
  const names = [first.name, second.name];
  const name = (isBeside && b.box.left < a.box.left ? names.toReversed() : names).join(" ");
  const isOpen = details.open && (current === first || current === second);
  removePin(first.dish);
  removePin(second.dish);
  discard(first);
  discard(second);
  const card = createCard({ ...dish, name, ...(price && { price }) });
  first.row.replaceWith(card.row);
  second.row.remove();
  cards.splice(cards.indexOf(first), 1, card);
  cards.splice(cards.indexOf(second), 1);
  if (editing === first || editing === second) {
    editing = card;
  }
  if (isOpen) {
    openDetails(card);
  }
  return card;
}

async function resolveCard(card: Card, match: Match, signal: AbortSignal) {
  if (match.info) {
    showInfo(card, match.info);
    if (!match.info.similar) {
      return;
    }
  }
  const result = await refineMatch(match, signal);
  if (card.row.isConnected && (!match.info || result !== match.info)) {
    showInfo(card, result);
  }
}

async function lookUp(only?: Card) {
  const menu = cards.flatMap(({ dish }) => (dish ? [dish] : []));
  const targets = [...cards];
  const signal = session.signal;
  const matches = await matchDishes(menu);
  if (signal.aborted) {
    return;
  }
  // Give the whole menu one time budget, including the queue on very long menus.
  const online = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  matches.forEach(({ same }, i) => {
    const [first, second] = [targets[i], same === undefined ? undefined : targets[same]];
    if (first && second && same !== undefined && i < same) {
      const card = mergeCards(first, second);
      if (card) {
        targets[i] = card;
        only = only === first || only === second ? card : only;
      }
    }
  });
  filter();
  matches.forEach((match, i) => {
    const card = targets[i];
    if (card && card.row.isConnected && (!only || card === only)) {
      void resolveCard(card, match, online);
    }
  });
}

function filter() {
  const query = dishKey(search.value);
  let count = 0;
  for (const { row, name, dish } of cards) {
    row.hidden = !dishKey(name).includes(query) && !dishKey(dish?.section ?? "").includes(query);
    if (!row.hidden) {
      count++;
    }
  }
  element("dish-count").textContent = query ? `${count} / ${cards.length}` : String(cards.length);
  const empty = element("nothing-found");
  empty.textContent = cards.length
    ? "No matching dishes. Try a different name."
    : "Add a dish or try a new photo.";
  empty.hidden = count > 0;
}

export function clearGallery() {
  session.abort();
  session = new AbortController();
  cards.forEach(discard);
  cards.length = 0;
  list.replaceChildren();
  search.value = "";
  element("results").hidden = true;
  element("switch-view").hidden = true;
}

function showPhoto(photo: boolean) {
  element("scan").classList.toggle("show-photo", photo);
  pressed(element("show-photo"), photo);
  pressed(element("show-dishes"), !photo);
}

/** Whether to start with the menu photo, on screens too narrow for both, unless the dishes were chosen last. */
function prefersPhoto() {
  try {
    return localStorage.getItem(VIEW_KEY) !== "dishes";
  } catch {
    // Storage is blocked, but the current tab still has the last choice.
    return element("show-dishes").getAttribute("aria-pressed") !== "true";
  }
}

function chooseView(view: "photo" | "dishes") {
  showPhoto(view === "photo");
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage is full or blocked, so the next visit may start with another view.
  }
}

export function showDishes(dishes: readonly Dish[], title: string) {
  element("results-title").textContent = title;
  element("results").hidden = false;
  element("switch-view").hidden = false;
  showPhoto(prefersPhoto());
  cards.push(...dishes.map(createCard));
  list.replaceChildren(...cards.map(({ row }) => row));
  list.parentElement?.scrollTo(0, 0);
  filter();
  void lookUp();
}

function sourceLink(text: string, url: string) {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = text;
  return link;
}

function visibleCards() {
  return saved.open ? savedCards : cards.filter(({ row }) => !row.hidden);
}

/** Uses the card's photo once it has loaded, instead of requesting it separately. */
function showDetailPhoto({ image, info }: Card) {
  // A better match replaces the card's old photo only after the new one loads.
  const loaded = !image.hidden && !!info && image.getAttribute("src") === info.imageUrl;
  detailImage.hidden = !loaded;
  detailImage.alt = info?.title ?? "";
  if (loaded) {
    detailImage.src = info.imageUrl;
  } else {
    detailImage.removeAttribute("src");
  }
}

function fillDetails(card: Card) {
  const { name, info, dish } = card;
  const loading = card.row.classList.contains("loading");
  const title = element("details-title");
  title.dir = "auto";
  title.textContent = name;
  const match =
    info && dishKey(info.title) !== dishKey(name)
      ? info.similar
        ? `Similar to ${info.title}`
        : info.title
      : "";
  element("details-match").textContent = [dish?.price, match].filter(Boolean).join(" · ");
  element("details-summary").textContent =
    info?.summary ??
    (loading
      ? "Looking for a photo…"
      : "No photo found. Try a different spelling or search for images.");
  showDetailPhoto(card);
  const credit = element("credit");
  credit.replaceChildren();
  const photo = info && photoCredit(info.pageUrl);
  if (photo) {
    credit.append(
      "Photo by ",
      sourceLink(photo.author, photo.source),
      " · ",
      sourceLink(photo.license, photo.licenseUrl),
      " · Resized and cropped",
    );
  } else if (info) {
    credit.append(sourceLink("Source", info.pageUrl));
  }
  element<HTMLAnchorElement>("details-google").href =
    `https://www.google.com/search?${new URLSearchParams({ q: name, udm: "2" })}`;
  element("edit").hidden = !dish;
  updateHeart(card);
  const items = visibleCards();
  element("position").textContent = `${items.indexOf(card) + 1} of ${items.length}`;
  element("previous").hidden = element("next").hidden = items.length < 2;
}

function openDetails(card: Card) {
  if (card.row.hidden) {
    search.value = "";
    filter();
  }
  current = card;
  fillDetails(card);
  if (!details.open) {
    details.showModal();
  }
  details.scrollTop = 0;
}

function move(amount: number) {
  const items = visibleCards();
  const index = current ? items.indexOf(current) : -1;
  const next = items[(index + amount + items.length) % items.length];
  if (next) {
    openDetails(next);
  }
}

function edit(card?: Card) {
  editing = card;
  nameInput.value = card?.name ?? "";
  element("editor-title").textContent = card ? "Edit dish" : "Add a dish";
  element("remove").hidden = !card;
  editor.showModal();
  nameInput.select();
}

function applyEdit(name?: string) {
  const index = editing ? cards.indexOf(editing) : cards.length;
  if (editing?.dish) {
    removePin(editing.dish);
    discard(editing);
    editing.row.remove();
    cards.splice(index, 1);
  }
  const previous = editing?.dish;
  editing = undefined;
  editor.close();
  details.close();
  if (name) {
    const line = previous?.line ?? {
      text: name,
      confidence: 1,
      size: 0,
      box: { top: 0, left: 0, width: 0, height: 0 },
    };
    // What's next to a misread name may not be a translation of the corrected one.
    const { translation: _, ...rest } = previous ?? {};
    const card = createCard({ ...rest, line, name });
    list.insertBefore(card.row, cards[index]?.row ?? null);
    cards.splice(index, 0, card);
    search.value = "";
    card.row.scrollIntoView({ block: "nearest" });
    void lookUp(card);
    openDetails(card);
  }
  filter();
}

function setLayout(compact: boolean) {
  list.classList.toggle("compact", compact);
  pressed(element("grid"), !compact);
  pressed(element("list"), compact);
}

export function setupGallery() {
  updateCount();
  element("saved-button").addEventListener("click", showSaved);
  search.addEventListener("input", filter);
  element("show-photo").addEventListener("click", () => chooseView("photo"));
  element("show-dishes").addEventListener("click", () => chooseView("dishes"));
  element("grid").addEventListener("click", () => setLayout(false));
  element("list").addEventListener("click", () => setLayout(true));
  element("edit").addEventListener("click", () => edit(current));
  element("add").addEventListener("click", () => edit());
  element("remove").addEventListener("click", () => applyEdit());
  element("edit-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (name) {
      applyEdit(name);
    }
  });
  saveDetail.addEventListener("click", () => current && favorite(current));
  detailImage.addEventListener("error", () => {
    detailImage.hidden = true;
  });
  details.addEventListener("close", () => {
    if (!details.open) {
      current = undefined;
      if (saved.open) {
        showSaved();
      }
    }
  });
  element("previous").addEventListener("click", () => move(-1));
  element("next").addEventListener("click", () => move(1));
  details.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") move(-1);
    if (event.key === "ArrowRight") move(1);
  });
}
