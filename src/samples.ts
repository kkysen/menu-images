import type { TextLine } from "./textBoxes";

type Course = readonly [title: string, items: readonly (readonly [name: string, price: number])[]];
type Menu = { title: string; ink: string; courses: readonly Course[] };

const menus: Record<string, Menu> = {
  italian: {
    title: "Trattoria",
    ink: "#416042",
    courses: [
      [
        "Starters",
        [
          ["Bruschetta", 8],
          ["Caprese Salad", 11],
        ],
      ],
      [
        "Mains",
        [
          ["Pizza Margherita", 16],
          ["Spaghetti Carbonara", 19],
          ["Lasagna", 18],
        ],
      ],
      ["Dessert", [["Tiramisu", 9]]],
    ],
  },
  japanese: {
    title: "Izakaya",
    ink: "#954124",
    courses: [
      [
        "Starters",
        [
          ["Edamame", 5],
          ["Gyoza", 8],
          ["Miso Soup", 4],
        ],
      ],
      [
        "Mains",
        [
          ["Sushi", 22],
          ["Tonkotsu Ramen", 16],
        ],
      ],
      ["Dessert", [["Mochi", 6]]],
    ],
  },
  mexican: {
    title: "Taquería",
    ink: "#20635b",
    courses: [
      [
        "Starters",
        [
          ["Guacamole", 7],
          ["Quesadilla", 9],
        ],
      ],
      [
        "Mains",
        [
          ["Tacos al Pastor", 13],
          ["Enchiladas", 15],
          ["Chilaquiles", 14],
        ],
      ],
      ["Dessert", [["Churros", 6]]],
    ],
  },
  indian: {
    title: "Spice Kitchen",
    ink: "#975118",
    courses: [
      [
        "Starters",
        [
          ["Samosa", 6],
          ["Garlic Naan", 5],
        ],
      ],
      [
        "Mains",
        [
          ["Butter Chicken", 17],
          ["Palak Paneer", 15],
          ["Chicken Biryani", 19],
        ],
      ],
      ["Dessert", [["Gulab Jamun", 7]]],
    ],
  },
};

/** Typeset the examples locally. We know their text boxes, so they can skip the OCR download. */
export async function drawSample(canvas: HTMLCanvasElement, id: string): Promise<TextLine[]> {
  const menu = menus[id];
  const context = canvas.getContext("2d");
  if (!context || !menu) {
    throw new Error("Sample unavailable");
  }
  await document.fonts.ready;
  canvas.width = 1000;
  canvas.height = 1320;
  context.fillStyle = "#fffbef";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = menu.ink;
  context.lineWidth = 3;
  context.strokeRect(32, 32, 936, 1256);
  context.lineWidth = 1;
  context.strokeRect(41, 41, 918, 1238);
  context.textBaseline = "middle";
  context.textAlign = "center";
  context.fillStyle = menu.ink;
  context.font = "italic 550 110px Fraunces, Georgia, serif";
  context.fillText(menu.title, 500, 160);
  context.font = '630 26px "DM Sans", sans-serif';
  context.fillText("D I N N E R    M E N U", 500, 260);

  const lines: TextLine[] = [];
  let y = 370;
  function print(text: string, x: number, size: number) {
    if (!context) {
      return;
    }
    context.fillText(text, x, y);
    const width = context.measureText(text).width;
    const left = context.textAlign === "right" ? x - width : x;
    const box = { top: y - size / 2, left, height: size, width };
    lines.push({ text, box, size, confidence: 1 });
  }
  for (const [course, entries] of menu.courses) {
    context.textAlign = "left";
    context.font = '700 30px "DM Sans", sans-serif';
    context.fillStyle = menu.ink;
    print(course.toUpperCase(), 107, 30);
    const width = context.measureText(course.toUpperCase()).width;
    context.fillRect(135 + width, y, 755 - width, 2);
    y += 82;
    for (const [name, price] of entries) {
      context.textAlign = "left";
      context.fillStyle = "#2f291e";
      context.font = "480 50px Fraunces, Georgia, serif";
      print(name, 107, 50);
      context.textAlign = "right";
      context.font = '430 39px "DM Sans", sans-serif';
      print(`$${price}`, 890, 39);
      y += 88;
    }
    y += 45;
  }
  return lines;
}
