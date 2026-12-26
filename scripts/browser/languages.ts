type Language = {
  minimum: number;
  dishes: string[];
  /** The photo to choose for each dish, when its names in two languages are needed for that. */
  photos?: string[];
};

const BILINGUAL_PHOTOS = [
  "xiaolongbao",
  "shengjian mantou",
  "har gow",
  "Shuizhuyu",
  "laziji",
  "hongshao rou",
];

/** Rendered once with Noto Sans so the same pixels are tested offline, even without the fonts. */
export const languages: Record<string, Language> = {
  french: {
    minimum: 6,
    dishes: [
      "Soupe à l'oignon",
      "Bœuf bourguignon",
      "Crème brûlée",
      "Coq au vin",
      "Salade niçoise",
      "Moules marinières",
    ],
  },
  chinese: {
    minimum: 6,
    dishes: ["宫保鸡丁", "麻婆豆腐", "小籠包", "红烧肉", "北京烤鸭", "酸辣汤"],
  },
  japanese: {
    minimum: 6,
    dishes: ["親子丼", "味噌ラーメン", "とんかつ", "カレーライス", "天ぷら", "餃子"],
  },
  mixed: {
    minimum: 6,
    dishes: ["宫保鸡丁", "Kung Pao Chicken", "麻婆豆腐", "Mapo Tofu", "北京烤鸭", "Peking Duck"],
  },
  // Both names on the same line.
  inline: {
    minimum: 6,
    dishes: [
      "Soup Dumplings 小笼包",
      "Pan Fried Buns 生煎包",
      "Shrimp Dumplings 虾饺",
      "Boiled Fish 水煮鱼",
      "Spicy Chicken 辣子鸡",
      "Braised Pork Belly 红烧肉",
    ],
    photos: BILINGUAL_PHOTOS,
  },
  // The Chinese name is smaller, under the English one.
  stacked: {
    minimum: 6,
    dishes: [
      "Soup Dumplings",
      "Pan Fried Buns",
      "Shrimp Dumplings",
      "Boiled Fish",
      "Spicy Chicken",
      "Braised Pork Belly",
    ],
    photos: BILINGUAL_PHOTOS,
  },
  korean: { minimum: 5, dishes: ["김치찌개", "비빔밥", "돼지갈비", "불고기", "냉면", "떡볶이"] },
  thai: {
    minimum: 6,
    dishes: ["ผัดไทย", "ต้มยำกุ้ง", "แกงเขียวหวาน", "ส้มตำ", "ข้าวผัด", "มัสมั่น"],
  },
  russian: {
    minimum: 6,
    dishes: ["Борщ", "Пельмени", "Салат Оливье", "Блины", "Солянка", "Шашлык"],
  },
  arabic: { minimum: 6, dishes: ["كشري", "شاورما", "فلافل", "حمص", "تبولة", "كنافة"] },
  hindi: {
    minimum: 6,
    dishes: ["पनीर टिक्का", "दाल मखनी", "समोसा", "बिरयानी", "गुलाब जामुन", "पकोड़ा"],
  },
  greek: {
    minimum: 6,
    dishes: ["Μουσακάς", "Σουβλάκι", "Χωριάτικη σαλάτα", "Τζατζίκι", "Σπανακόπιτα", "Μπακλαβάς"],
  },
  tamil: { minimum: 4, dishes: ["மசாலா தோசை", "இட்லி", "வடை", "சாம்பார்"] },
  telugu: { minimum: 4, dishes: ["మసాలా దోశ", "ఇడ్లీ", "బిర్యానీ", "పెసరట్టు"] },
};
