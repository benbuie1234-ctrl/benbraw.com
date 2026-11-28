// Editorial copy for the shop, keyed by Fourthwall product slug.
// Prices, sizes and photos still come from Fourthwall; this file is the words around them.
// A product without an entry here falls back to its Fourthwall description.
//
// Fields:
//   collection  – collection name shown above the title and on the placard
//   piece       – piece number within the collection (shown as "Piece 001")
//   tagline     – one line under the title
//   story       – paragraphs of product description
//   placard     – gallery-label rows: [label, value]
//   manifesto   – big statement section: { line1, line2, sign }
//   worn        – heading for the photos-worn section; `em` part is set in the script font
//   cta         – button under the worn photos

export const COLLECTIONS = {
  club: {
    name: "The 0.01% Club",
    manifesto: {
      line1: "99.99% will settle.",
      line2: "This was made for the rest.",
      sign: "the 0.01% club",
    },
  },
};

export const EDITORIAL = {
  "0-01-club-rose-jacket": {
    collection: "club",
    piece: "001",
    tagline: "For the few who don't stop.",
    story: [
      "Everyone says they want it. Almost nobody does the work.",
      "The 0.01% Club Rose Jacket is for the ones who do: the early mornings, the late nights, the plan with no plan B. The roses are the reward. The club is what it takes to earn them.",
      "Wear it as a reminder of where you're going, or as proof you're already there.",
    ],
    placard: [
      ["Piece", "0.01% Club Rose Jacket"],
      ["Collection", "The 0.01% Club"],
      ["Colorway", "Black / Rose"],
      ["Edition", "Made to order, one at a time"],
    ],
    worn: { text: "Dressed like you're", em: "already there" },
    cta: "Join the club",
  },
};

export function editorialFor(product) {
  const e = EDITORIAL[product.slug];
  if (!e) return null;
  return { ...e, collectionInfo: COLLECTIONS[e.collection] || null };
}
